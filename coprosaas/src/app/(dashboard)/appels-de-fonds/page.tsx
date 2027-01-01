// ============================================================
// Page : Appels de fonds
// ============================================================
import type { Metadata } from 'next';
export const metadata: Metadata = { title: 'Appels de fonds' };

import { createClient } from '@/lib/supabase/server';
import { requireCoproAccess } from '@/lib/supabase/require-copro-access';
import EmptyState from '@/components/ui/EmptyState';
import EarlierYearLink from '@/components/ui/EarlierYearLink';
import { hasRowsBefore, premiereAnnee } from '@/lib/earlier-year';
import AppelFondsActions from './AppelFondsActions';
import AppelFondsCard from './AppelFondsCard';
import AppelFondsSerieCard from './AppelFondsSerieCard';
import AnneeSelector from '@/components/ui/AnneeSelector';
import { Wallet } from 'lucide-react';
import { hasChargesSpecialesAddon, isSubscribed } from '@/lib/subscription';
import UpgradeBanner from '@/components/ui/UpgradeBanner';
import ReadOnlyBanner from '@/components/ui/ReadOnlyBanner';
import PageHelp from '@/components/ui/PageHelp';
import { anneeCourante, aujourdhuiParis, exerciceAppel, lireAnnee } from '@/lib/exercice';
import { buildAppelPostes, estEnRetard } from '@/lib/appel-repartition';
import { budgetVotePourExercice, type BudgetResolution, type BudgetVote } from '@/lib/ag-import';
import { formatDate, formatEuros } from '@/lib/utils';

interface Poste { libelle: string; categorie: string; montant: number }

function parsePostes(description: string | null | undefined): Poste[] | null {
  if (!description) return null;
  try {
    const parsed = JSON.parse(description);
    if (Array.isArray(parsed) && parsed.length > 0 && 'libelle' in parsed[0]) return parsed;
  } catch { /* not JSON */ }
  return null;
}

// Extrait la clé de série et le numéro (ex. "Appel 2026 — 2/4" → { base: "Appel 2026", n: 2, total: 4 })
function parseSerie(titre: string): { base: string; n: number; total: number } | null {
  const m = titre.match(/^(.+) — (\d+)\/(\d+)$/);
  if (!m) return null;
  return { base: m[1], n: parseInt(m[2]), total: parseInt(m[3]) };
}

export default async function AppelsDeFondsPage({ searchParams }: { searchParams: Promise<{ annee?: string; new?: string }> }) {
  const { annee: anneeParam, new: newParam } = await searchParams;

  const supabase = await createClient();
  const { user, selectedCoproId, role: userRole, copro: copropriete, trialUsed } = await requireCoproAccess();
  const anneeMin = await premiereAnnee(selectedCoproId);
  const annee = Math.max(lireAnnee(anneeParam) ?? anneeCourante(), anneeMin);
  // role === null = nouveau compte sans copropriété → traité comme syndic (cohérent avec le layout)
  const isSyndic = userRole === 'syndic' || userRole === null;

  const coproprietes = copropriete ? [{ id: copropriete.id, nom: copropriete.nom }] : [];
  const db = supabase; // Les RLS policies autorisent la lecture pour les deux rôles

  const [{ data: appelsProches, error: appelsError }, { data: coproAddons }, { data: mesFiches }] = await Promise.all([
    db
      .from('appels_de_fonds')
      .select('*, coproprietes(nom), lignes_appels_de_fonds(id, montant_du, regularisation_ajustement, paye, date_paiement, coproprietaires(id, nom, prenom, email))')
      .eq('copropriete_id', selectedCoproId ?? 'none')
      // Un exercice peut différer d'un an de l'échéance : filtrage précis ci-dessous.
      .gte('date_echeance', `${annee - 1}-01-01`)
      .lt('date_echeance', `${annee + 2}-01-01`)
      .order('date_echeance', { ascending: true }),
    db
      .from('copro_addons')
      .select('addon_key, status, current_period_end, cancel_at_period_end')
      .eq('copropriete_id', selectedCoproId ?? 'none'),
    isSyndic
      ? Promise.resolve({ data: [] as { id: string }[] })
      : db
          .from('coproprietaires')
          .select('id')
          .eq('copropriete_id', selectedCoproId ?? 'none')
          .eq('user_id', user.id),
  ]);
  const appels = (appelsProches ?? []).filter((appel) => exerciceAppel(appel) === annee);
  // Un copropriétaire ne reçoit que ses propres lignes.
  const mesIds = new Set((mesFiches ?? []).map((fiche) => fiche.id));

  // Statuts e-mail par appel et par destinataire (Envoyé / Ouvert / Erreur)
  type EmailStatut = 'ouvert' | 'envoyé' | 'erreur';
  const EMAIL_PRIORITY: Record<EmailStatut, number> = { ouvert: 3, envoyé: 2, erreur: 1 };
  const emailStatusByAppelId = new Map<string, Record<string, EmailStatut>>();
  const appelIds = appels.map((a) => a.id);
  if (appelIds.length > 0) {
    const { data: emailDeliveries } = await db
      .from('email_deliveries')
      .select('appel_de_fonds_id, recipient_email, status')
      .in('appel_de_fonds_id', appelIds);
    for (const d of emailDeliveries ?? []) {
      if (!d.appel_de_fonds_id || !d.recipient_email) continue;
      let statut: EmailStatut;
      if (d.status === 'opened' || d.status === 'clicked') statut = 'ouvert';
      else if (d.status === 'failed' || d.status === 'bounced' || d.status === 'complained') statut = 'erreur';
      else statut = 'envoyé';
      const map = emailStatusByAppelId.get(d.appel_de_fonds_id) ?? {};
      const email = d.recipient_email.toLowerCase();
      const existing = map[email] as EmailStatut | undefined;
      if (!existing || EMAIL_PRIORITY[statut] > EMAIL_PRIORITY[existing]) {
        map[email] = statut;
      }
      emailStatusByAppelId.set(d.appel_de_fonds_id, map);
    }
  }

  const today = aujourdhuiParis();
  const canWrite = isSubscribed(copropriete?.plan);
  const specialChargesEnabled = hasChargesSpecialesAddon(coproAddons ?? []);

  // Les brouillons sont des données internes au syndic : les masquer aux copropriétaires
  const filteredAppels = isSyndic ? appels : appels.filter((a) => a.statut !== 'brouillon');

  // ── Calculer les stats par appel ──────────────────────────────────────────
  type AppelWithStats = {
    appel: (typeof appels)[number];
    lignes: ReturnType<typeof normaliseLignes>;
    postes: Poste[] | null;
    nbPayes: number;
    nbImpayes: number;
    pctPaye: number;
  };

  const normaliseLignes = (raw: unknown[]) =>
    raw.map((l: unknown) => {
      const ligne = l as Record<string, unknown>;
      return {
        ...ligne,
        coproprietaires: Array.isArray(ligne.coproprietaires) ? (ligne.coproprietaires[0] ?? null) : ligne.coproprietaires,
      };
    });

  const withStats: AppelWithStats[] = filteredAppels.map((appel) => {
    const lignes = normaliseLignes((appel.lignes_appels_de_fonds ?? []) as unknown[])
      .filter((ligne) => isSyndic || mesIds.has((ligne as { coproprietaires?: { id?: string } | null }).coproprietaires?.id ?? ''));
    const stats = lignes as unknown as { paye: boolean; montant_du: number }[];
    const nbPayes = stats.filter((l) => l.paye).length;
    const nbImpayes = appel.statut !== 'annulee' && estEnRetard(appel.date_echeance, today) ? stats.length - nbPayes : 0;
    const total = stats.reduce((sum, l) => sum + l.montant_du, 0);
    const paye = stats.reduce((sum, l) => sum + (l.paye ? l.montant_du : 0), 0);
    const pctPaye = total > 0 ? Math.round((paye / total) * 100) : stats.length > 0 && nbPayes === stats.length ? 100 : 0;
    // Les lignes sont transmises séparément : ne pas les embarquer deux fois côté navigateur.
    const postes = parsePostes(appel.description) ? buildAppelPostes(appel) as Poste[] : null;
    return { appel: { ...appel, lignes_appels_de_fonds: [] }, lignes: lignes as ReturnType<typeof normaliseLignes>, postes, nbPayes, nbImpayes, pctPaye };
  });

  // ── Grouper les séries ────────────────────────────────────────────────────
  // Une série = appels partageant le même ag_resolution_id (non null) ET dont le titre finit en "— N/M"
  type SerieGroup = {
    key: string;
    serieTitre: string;
    agResolutionId: string;
    items: AppelWithStats[];
  };

  const seriesMap = new Map<string, SerieGroup>();
  const singles: AppelWithStats[] = [];

  for (const item of withStats) {
    const parsed = parseSerie(item.appel.titre);
    if (parsed && item.appel.ag_resolution_id) {
      const key = `${item.appel.ag_resolution_id}__${parsed.base}`;
      if (!seriesMap.has(key)) {
        seriesMap.set(key, { key, serieTitre: parsed.base, agResolutionId: item.appel.ag_resolution_id, items: [] });
      }
      seriesMap.get(key)!.items.push(item);
    } else {
      singles.push(item);
    }
  }

  // Les series avec un seul élément sont traitées comme singles
  const confirmedSeries: SerieGroup[] = [];
  for (const serie of seriesMap.values()) {
    if (serie.items.length > 1) {
      serie.items.sort((a, b) => {
        const pa = parseSerie(a.appel.titre);
        const pb = parseSerie(b.appel.titre);
        return (pa?.n ?? 0) - (pb?.n ?? 0);
      });
      confirmedSeries.push(serie);
    } else {
      singles.push(...serie.items);
    }
  }

  // Les appels annulés passent en bas de liste (tri stable : l'ordre par échéance est conservé)
  const isCancelledItem = (item: AppelWithStats) => item.appel.statut === 'annulee';
  const cancelledRank = (cancelled: boolean) => (cancelled ? 1 : 0);
  singles.sort((a, b) => cancelledRank(isCancelledItem(a)) - cancelledRank(isCancelledItem(b)));
  const isSerieCancelled = (serie: SerieGroup) => serie.items.every(isCancelledItem);
  confirmedSeries.sort((a, b) => cancelledRank(isSerieCancelled(a)) - cancelledRank(isSerieCancelled(b)));

  const totalCount = confirmedSeries.length + singles.length;
  const hasEarlier = totalCount === 0
    && await hasRowsBefore(db, 'appels_de_fonds', 'date_echeance', selectedCoproId ?? 'none', annee);

  // Liste vide mais budget voté en AG : proposer d'en créer les appels.
  let budgetVote: BudgetVote | null = null;
  let budgetDejaAppele = false;
  if (isSyndic && totalCount === 0 && !appelsError) {
    const { data: ags } = await db
      .from('assemblees_generales')
      .select('id, date_ag')
      .eq('copropriete_id', selectedCoproId ?? 'none')
      .eq('statut', 'terminee');
    if (ags?.length) {
      const { data: resolutions } = await db
        .from('resolutions')
        .select('id, ag_id, titre, type_resolution, budget_postes, fonds_travaux_montant, montant_travaux')
        .in('ag_id', ags.map((ag) => ag.id))
        .in('type_resolution', ['budget_previsionnel', 'revision_budget', 'fonds_travaux', 'revision_fonds_travaux'])
        .eq('statut', 'approuvee');
      budgetVote = budgetVotePourExercice(ags, (resolutions ?? []) as (BudgetResolution & { ag_id: string })[], annee);
    }
    if (budgetVote) {
      const { count } = await db
        .from('appels_de_fonds')
        .select('id', { count: 'exact', head: true })
        .in('ag_resolution_id', budgetVote.resolutionIds)
        .neq('statut', 'annulee');
      budgetDejaAppele = (count ?? 0) > 0;
    }
  }
  const budgetAAppeler = budgetDejaAppele ? null : budgetVote;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* ── Bandeau lecture seule ── */}
      {isSyndic && !canWrite && <ReadOnlyBanner trialUsed={trialUsed} />}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">{isSyndic ? 'Appels de fonds' : 'Mes charges'}</h2>
          <p className="text-gray-500 mt-1">{totalCount} appel(s) de fonds</p>
        </div>
        <div className="flex items-center gap-3">
          <AnneeSelector annee={annee} min={anneeMin} />
          {isSyndic && totalCount > 0 && (canWrite ? <AppelFondsActions coproprietes={coproprietes ?? []} specialChargesEnabled={specialChargesEnabled} autoOpen={newParam === '1'} /> : <UpgradeBanner compact />)}
        </div>
      </div>

      <PageHelp tone={isSyndic ? 'blue' : 'slate'} helpHref={isSyndic ? '/aide#premier-appel-fonds' : undefined}>
        {isSyndic
          ? 'Les appels de fonds correspondent aux provisions demandées aux copropriétaires pour financer le budget voté en AG et les dépenses à venir. Pour un appel standard, importez le budget voté en AG ; sinon, créez un appel exceptionnel.'
          : 'Consultez ici vos avis de paiement, leurs échéances et l’état de vos règlements pour l’exercice en cours.'}
      </PageHelp>

      {appelsError && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          Les appels de fonds n&apos;ont pas pu être chargés. Rechargez la page.
        </p>
      )}

      {totalCount > 0 ? (
        <div className="space-y-3">
          {/* Séries */}
          {confirmedSeries.map((serie) => (
            <AppelFondsSerieCard
              key={serie.key}
              serieTitre={serie.serieTitre}
              agResolutionId={serie.agResolutionId}
              total={serie.items.filter((i) => !isCancelledItem(i)).reduce((s, i) => s + i.appel.montant_total, 0)}
              nbVersements={parseSerie(serie.items[0].appel.titre)?.total ?? serie.items.length}
              appels={serie.items.map((item) => ({
                id: item.appel.id,
                titre: item.appel.titre,
                montant_total: item.appel.montant_total,
                date_echeance: item.appel.date_echeance,
                nbPayes: item.nbPayes,
                nbImpayes: item.nbImpayes,
                pctPaye: item.pctPaye,
                lignesCount: item.lignes.length,
                numero: parseSerie(item.appel.titre)?.n ?? 1,
                annule: isCancelledItem(item),
              }))}
              appelCards={serie.items.map((item) => (
                <AppelFondsCard
                  key={item.appel.id}
                  appel={{ ...item.appel, copropriete_id: selectedCoproId ?? undefined }}
                  lignes={item.lignes as Parameters<typeof AppelFondsCard>[0]['lignes']}
                  postes={item.postes}
                  isSyndic={isSyndic}
                  canWrite={canWrite}
                  emailStatusByEmail={emailStatusByAppelId.get(item.appel.id) ?? null}
                />
              ))}
            />
          ))}

          {/* Appels individuels */}
          {singles.map((item) => (
            <AppelFondsCard
              key={item.appel.id}
              appel={{ ...item.appel, copropriete_id: selectedCoproId ?? undefined }}
              lignes={item.lignes as Parameters<typeof AppelFondsCard>[0]['lignes']}
              postes={item.postes}
              isSyndic={isSyndic}
              canWrite={canWrite}
              emailStatusByEmail={emailStatusByAppelId.get(item.appel.id) ?? null}
            />
          ))}
        </div>
      ) : !appelsError && (
        <>
          {budgetAAppeler ? (
            <EmptyState
              icon={<Wallet size={48} strokeWidth={1.5} />}
              title={`Budget ${annee} voté : appels à créer`}
              description={`Assemblée du ${formatDate(budgetAAppeler.dateAg)} : budget ${formatEuros(budgetAAppeler.budget)}${budgetAAppeler.fondsTravaux > 0 ? ` et fonds de travaux ${formatEuros(budgetAAppeler.fondsTravaux)}` : ''}. Aucun appel de fonds n’est encore créé.`}
              action={canWrite ? (
                <AppelFondsActions
                  coproprietes={coproprietes ?? []}
                  showLabel
                  label="Créer les appels depuis le budget voté"
                  budgetResolutionIds={budgetAAppeler.resolutionIds}
                  specialChargesEnabled={specialChargesEnabled}
                  autoOpen={newParam === '1'}
                />
              ) : <UpgradeBanner />}
            />
          ) : (
            <EmptyState
              icon={<Wallet size={48} strokeWidth={1.5} />}
              title={hasEarlier ? `Aucun appel de fonds en ${annee}` : 'Aucun appel de fonds'}
              description={isSyndic
                ? budgetDejaAppele
                  ? `Les appels du budget ${annee} sont rattachés à une autre année (date d’échéance).`
                  : 'Pour un appel standard, importez le budget voté en AG. Sinon, créez un appel exceptionnel.'
                : undefined}
              action={isSyndic && (canWrite ? <AppelFondsActions coproprietes={coproprietes ?? []} showLabel specialChargesEnabled={specialChargesEnabled} autoOpen={newParam === '1'} /> : <UpgradeBanner />)}
            />
          )}
          {hasEarlier && <EarlierYearLink annee={annee - 1} />}
        </>
      )}
    </div>
  );
}