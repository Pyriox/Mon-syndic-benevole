// ============================================================
// Page : Régularisation de charges
// Calcul exercice par exercice, déclenché manuellement après AG
// ============================================================
import type { Metadata } from 'next';
export const metadata: Metadata = { title: 'Régularisation' };

import { createClient } from '@/lib/supabase/server';
import { requireCoproAccess } from '@/lib/supabase/require-copro-access';
import AnneeSelector from '@/components/ui/AnneeSelector';
import Card from '@/components/ui/Card';
import EmptyState from '@/components/ui/EmptyState';
import { formatEuros, formatDate } from '@/lib/utils';
import { isSubscribed } from '@/lib/subscription';
import ReadOnlyBanner from '@/components/ui/ReadOnlyBanner';
import UpgradeBanner from '@/components/ui/UpgradeBanner';
import PageHelp from '@/components/ui/PageHelp';
import { ArrowLeftRight, Info, Lock } from 'lucide-react';
import ExerciceCreate from './ExerciceCreate';
import RegularisationTable from './RegularisationTable';
import CloturerButton from './CloturerButton';
import { premiereAnnee } from '@/lib/earlier-year';
import { anneeCourante, lireAnnee } from '@/lib/exercice';
import { libelleSolde, sensDuSolde } from '@/lib/balance';
import { calculerMontantsRegularisation, calculPerime, regularisationVide } from '@/lib/regularisation-calcul';
import { chargerDonneesRegularisation } from '@/lib/regularisation-server';

export default async function RegularisationPage({
  searchParams,
}: {
  searchParams: Promise<{ annee?: string }>;
}) {
  const { annee: anneeParam } = await searchParams;

  const supabase = await createClient();
  const { selectedCoproId, role: userRole, copro: copropriete, user, trialUsed } = await requireCoproAccess();
  const anneeMin = await premiereAnnee(selectedCoproId);
  // Par défaut, afficher l'exercice de l'année précédente (le seul qui peut être régularisé)
  const annee = Math.max(lireAnnee(anneeParam) ?? anneeCourante() - 1, anneeMin);

  const isSyndic = userRole === 'syndic' || userRole === null;
  const canWrite = isSubscribed(copropriete?.plan);
  const scopeId = selectedCoproId ?? 'none';

  // Exercice pour l'année sélectionnée
  const { data: exercice, error: exerciceError } = await supabase
    .from('exercices')
    .select('id, copropriete_id, annee, date_debut, date_fin, statut, cloture_at')
    .eq('copropriete_id', scopeId)
    .eq('annee', annee)
    .maybeSingle();

  const isCloture = exercice?.statut === 'cloture';
  const anneeEnCours = anneeCourante();
  const canCalculate = annee < anneeEnCours;
  // Un calcul provisoire reste interne au syndic.
  const provisoireMasque = !isSyndic && Boolean(exercice) && !isCloture;

  // Lignes de régularisation si exercice existe
  const { data: lignes, error: lignesError } = exercice && !provisoireMasque
    ? await supabase
        .from('regularisation_lignes')
        .select('*, coproprietaires(id, nom, prenom, raison_sociale)')
        .eq('exercice_id', exercice.id)
        // Trier : solde + élevé en premier (les débiteurs avant les créditeurs)
        .order('balance', { ascending: false })
    : { data: null, error: null };

  // Contrôles avant clôture : calcul à jour, exercice non vide, lots tous attribués
  let lotsSansProprietaire = 0;
  let perime = false;
  let verificationImpossible = false;
  if (isSyndic && exercice && !isCloture && lignes) {
    try {
      const donnees = await chargerDonneesRegularisation(supabase, { ...exercice, annee });
      lotsSansProprietaire = donnees.lots.filter((lot) => !lot.coproprietaire_id).length;
      perime = lignes.length > 0 && calculPerime(lignes, calculerMontantsRegularisation(donnees, annee));
    } catch (error) {
      console.error('[regularisation] contrôle du calcul impossible :', error);
      verificationImpossible = true;
    }
  }
  const vide = regularisationVide(lignes ?? []);
  const blocageCloture = vide
    ? 'Rien à clôturer : aucun appel ni dépense sur cet exercice.'
    : perime
      ? 'Recalculez avant de clôturer : les données ont changé.'
      : verificationImpossible
        ? 'Le calcul n’a pas pu être vérifié. Rechargez la page.'
        : undefined;

  // Pour les copropriétaires : trouver leur fiche pour n'afficher que leur ligne
  let currentCoproprietaireId: string | null = null;
  if (!isSyndic && exercice) {
    const { data: myFiche } = await supabase
      .from('coproprietaires')
      .select('id')
      .eq('copropriete_id', scopeId)
      .eq('user_id', user.id)
      .maybeSingle();
    currentCoproprietaireId = myFiche?.id ?? null;
  }

  // Stats globales (calculées côté serveur pour éviter l'hydratation)
  const totalAppele = (lignes ?? []).reduce((s, l) => s + l.montant_appele, 0);
  const totalReel = (lignes ?? []).reduce((s, l) => s + l.montant_reel, 0);
  const totalBalance = (lignes ?? []).reduce((s, l) => s + l.balance, 0);
  const sensTotal = sensDuSolde(totalBalance);

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {isSyndic && !canWrite && <ReadOnlyBanner trialUsed={trialUsed} />}

      {/* ── En-tête ── */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Régularisation de charges</h2>
          <p className="text-gray-500 mt-1">
            Exercice {annee} — {isCloture ? 'clôturé' : exercice ? 'en cours de calcul' : 'non initialisé'}
          </p>
        </div>
        <AnneeSelector annee={annee} min={anneeMin} />
      </div>

      <PageHelp tone={isSyndic ? 'blue' : 'slate'} helpHref="/aide#regularisation-annuelle">
        {isSyndic ? (
          <span>
            Comparez les provisions appelées aux dépenses réelles pour déterminer le solde de chaque copropriétaire.{' '}
            <strong className="text-blue-900">« Doit »</strong> : un complément reste à payer.{' '}
            <strong className="text-blue-900">« Avoir »</strong> : un trop-perçu est en sa faveur.{' '}
            La clôture reporte ces soldes sur les comptes.
          </span>
        ) : (
          'Consultez ici, après clôture, si l\u2019exercice fait apparaître un complément à payer ou un avoir en votre faveur.'
        )}
      </PageHelp>

      {/* ── Exercice non encore achevé (année en cours ou future) ── */}
      {!canCalculate && (
        <Card>
          <div className="flex items-start gap-3">
            <div className="p-2.5 bg-amber-50 rounded-xl shrink-0">
              <Lock size={18} className="text-amber-700" />
            </div>
            <div>
              <p className="font-semibold text-gray-900">Exercice {annee} {annee === anneeEnCours ? 'en cours' : 'à venir'}</p>
              <p className="text-sm text-gray-500 mt-1">
                La régularisation ne peut être calculée qu&apos;après la clôture de l&apos;exercice,
                à partir du <strong>1er janvier {annee + 1}</strong>.
                Les dépenses du 31 décembre {annee} doivent toutes être saisies avant de lancer le calcul.
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* ── Pas encore d'exercice (année passée) ── */}
      {canCalculate && !exercice && isSyndic && (
        <EmptyState
          icon={<ArrowLeftRight size={48} strokeWidth={1.5} />}
          title={`Exercice ${annee} non initialisé`}
          description={`Calculez la régularisation des charges pour l'exercice ${annee}. Les provisions appelées et les dépenses réelles seront comparées pour chaque copropriétaire.`}
          action={
            canWrite ? (
              <ExerciceCreate coproprieteId={scopeId} annee={annee} />
            ) : (
              <UpgradeBanner />
            )
          }
        />
      )}

      {/* ── Vue copropriétaire sans exercice ── */}
      {canCalculate && !exercice && !isSyndic && (
        <EmptyState
          icon={<ArrowLeftRight size={48} strokeWidth={1.5} />}
          title={`Aucune régularisation ${annee}`}
          description="Le syndic n'a pas encore calculé la régularisation pour cet exercice."
        />
      )}

      {(exerciceError || lignesError) && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          La régularisation n&apos;a pas pu être chargée. Rechargez la page.
        </p>
      )}

      {provisoireMasque && (
        <EmptyState
          icon={<ArrowLeftRight size={48} strokeWidth={1.5} />}
          title={`Régularisation ${annee} non arrêtée`}
          description="Le syndic n'a pas encore clôturé cet exercice. Votre solde sera visible ici après la clôture."
        />
      )}

      {/* ── Exercice trouvé ── */}
      {exercice && !provisoireMasque && (
        <>
          {/* Statut */}
          <div className="flex items-center gap-3 flex-wrap">
            {isCloture ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-green-100 text-green-700 text-sm font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-green-500 shrink-0" />
                Clôturé le {formatDate(exercice.cloture_at)}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-100 text-blue-700 text-sm font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
                Calcul provisoire — non clôturé
              </span>
            )}
          </div>

          {/* Stats globales */}
          {(lignes ?? []).length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Card>
                <p className="text-xs text-gray-500 mb-1">Provisions appelées</p>
                <p className="text-xl font-bold text-gray-900">{formatEuros(totalAppele)}</p>
                <p className="text-xs text-gray-500 mb-1">Hors fonds de travaux et reports antérieurs</p>
              </Card>
              <Card>
                <p className="text-xs text-gray-500 mb-1">Dépenses réelles</p>
                <p className="text-xl font-bold text-gray-900">{formatEuros(totalReel)}</p>
                <p className="text-xs text-gray-500 mb-1">Charges et travaux, hors fonds de travaux</p>
              </Card>
              <Card>
                <p className="text-xs text-gray-500 mb-1">Solde net</p>
                <p className={`text-xl font-bold ${sensTotal === 'du' ? 'text-red-600' : sensTotal === 'avoir' ? 'text-green-700' : 'text-gray-900'}`}>
                  {libelleSolde(totalBalance)}
                </p>
                <p className="text-xs text-gray-500 mt-0.5">
                  {sensTotal === 'du' ? 'complément à appeler' : sensTotal === 'avoir' ? 'trop-perçu à imputer ou rembourser' : 'équilibré'}
                </p>
              </Card>
            </div>
          )}

          {/* Note pédagogique */}
          <div className="flex items-start gap-2.5 p-3 bg-blue-50 rounded-xl text-sm text-blue-700">
            <Info size={16} className="shrink-0 mt-0.5" />
            <p>
              La régularisation compare les provisions appelées aux dépenses réelles de l’exercice.
              {isCloture
                ? ' Les soldes ont été ajoutés aux comptes des copropriétaires.'
                : ' À la clôture, chaque solde est ajouté au compte du copropriétaire, puis imputé sur le prochain appel de fonds : aucun appel de régularisation n’est à créer.'}
              <strong className="text-red-700"> « Doit » = reste à payer</strong> · <strong className="text-green-700">« Avoir » = en faveur du copropriétaire</strong>
            </p>
          </div>

          {isSyndic && !isCloture && lotsSansProprietaire > 0 && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              {lotsSansProprietaire} lot{lotsSansProprietaire > 1 ? 's' : ''} sans copropriétaire : les dépenses sont réparties sur les autres lots.
              Attribuez-les avant de clôturer si ce n&apos;est pas voulu.
            </p>
          )}
          {isSyndic && !isCloture && blocageCloture && (lignes?.length ?? 0) > 0 && (
            <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              {blocageCloture}
            </p>
          )}

          {/* Table */}
          {lignes && lignes.length > 0 && (
            <RegularisationTable
              lignes={lignes as Parameters<typeof RegularisationTable>[0]['lignes']}
              isCloture={isCloture}
              isSyndic={isSyndic}
              canWrite={canWrite}
              currentCoproprietaireId={currentCoproprietaireId}
            />
          )}

          {lignes && lignes.length === 0 && (
            <Card>
              <p className="text-sm text-gray-500 text-center py-2">
                Aucun copropriétaire trouvé. Ajoutez des copropriétaires avant de calculer.
              </p>
            </Card>
          )}

          {/* Actions syndic */}
          {isSyndic && canWrite && !isCloture && (
            <div className="flex items-center gap-3 flex-wrap">
              <ExerciceCreate
                coproprieteId={scopeId}
                annee={annee}
                exerciceId={exercice.id}
                isRecalculate
              />
              <CloturerButton exerciceId={exercice.id} disabled={Boolean(blocageCloture)} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
