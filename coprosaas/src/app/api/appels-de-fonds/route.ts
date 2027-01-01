// ============================================================
// Route : POST /api/appels-de-fonds
// Crée un appel ou une série de versements, en une seule transaction.
// Les versements échus peuvent être enregistrés comme déjà réglés,
// uniquement sur demande explicite du syndic.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { hasChargesSpecialesAddon, isSubscribed } from '@/lib/subscription';
import { appelRpcError, fetchRepartitionLots } from '@/lib/appel-server';
import { computeAppelLignes, isFondsTravauxPoste, splitPostesByVersements } from '@/lib/appel-repartition';
import { getParisDateInputValue, type BudgetPosteDescription } from '@/lib/utils';

const TYPES_APPEL = ['budget_previsionnel', 'revision_budget', 'fonds_travaux', 'revision_fonds_travaux', 'travaux', 'exceptionnel'];
const MAX_VERSEMENTS = 60;
const MAX_POSTES = 200;
const MAX_CENTS = 100_000_000_000;

const fail = (message: string, status = 400) => NextResponse.json({ message }, { status });

function toCents(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const result = Math.round(value * 100);
  return Math.abs(value * 100 - result) < 1e-6 && result <= MAX_CENTS ? result : null;
}

function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parsePostes(value: unknown): BudgetPosteDescription[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_POSTES) return null;
  const postes: BudgetPosteDescription[] = [];
  for (const raw of value) {
    const p = raw as Record<string, unknown> | null;
    const libelle = typeof p?.libelle === 'string' ? p.libelle.trim() : '';
    if (!p || !libelle || libelle.length > 300 || toCents(p.montant) === null) return null;
    const groupe = p.repartition_type === 'groupe';
    const cible = typeof p.repartition_cible === 'string' ? p.repartition_cible.trim() : '';
    if (groupe && !cible) return null;
    postes.push({
      libelle,
      categorie: typeof p.categorie === 'string' ? p.categorie : null,
      montant: p.montant as number,
      repartition_type: groupe ? 'groupe' : 'generale',
      repartition_cible: groupe ? cible : null,
    });
  }
  return postes;
}

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return fail('Non autorisé', 401);

  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return fail('Requête invalide.');

  const coproprieteId = typeof body.coproprieteId === 'string' ? body.coproprieteId : '';
  const titre = typeof body.titre === 'string' ? body.titre.trim() : '';
  const typeAppel = typeof body.typeAppel === 'string' ? body.typeAppel : '';
  const postes = parsePostes(body.postes);
  const versements = Array.isArray(body.versements) ? body.versements as Array<{ date?: unknown; montant?: unknown } | null> : [];

  if (!coproprieteId || !titre || titre.length > 200) return fail('Renseignez un titre (200 caractères maximum).');
  if (!TYPES_APPEL.includes(typeAppel)) return fail("Type d'appel invalide.");
  if (!postes) return fail('Ajoutez au moins un poste avec un libellé et un montant valides.');
  if (versements.length === 0 || versements.length > MAX_VERSEMENTS) return fail('Renseignez entre 1 et 60 versements.');
  if (!versements.every((v) => isDate(v?.date) && toCents(v?.montant) !== null)) {
    return fail('Chaque versement doit avoir une date et un montant positif.');
  }

  // Facultatif : à défaut, l'exercice est l'année de l'échéance.
  const exercice = body.exercice === undefined || body.exercice === null ? null : body.exercice;
  if (exercice !== null && !(
    typeof exercice === 'number' && Number.isInteger(exercice)
    && versements.every((v) => Math.abs(exercice - Number((v!.date as string).slice(0, 4))) <= 1)
  )) {
    return fail("L'exercice doit correspondre à l'année de chaque échéance, à un an près.");
  }

  const totalCents = postes.reduce((sum, poste) => sum + toCents(poste.montant)!, 0);
  const amounts = versements.map((v) => v!.montant as number);
  if (amounts.reduce((sum, amount) => sum + toCents(amount)!, 0) !== totalCents) {
    return fail("Le total de l'échéancier doit être égal au total des postes.");
  }
  // Un appel « fonds de travaux » est suivi en totalité sur ce compte : avec d'autres postes, il est mixte.
  const type = typeAppel === 'fonds_travaux' && !postes.every(isFondsTravauxPoste) ? 'exceptionnel' : typeAppel;

  const { data: copro } = await supabase
    .from('coproprietes')
    .select('id, syndic_id, plan')
    .eq('id', coproprieteId)
    .maybeSingle();
  if (!copro || copro.syndic_id !== user.id) return fail('Non autorisé', 403);
  if (!isSubscribed(copro.plan)) return fail('Abonnement requis pour créer un appel de fonds', 403);

  const admin = createAdminClient();
  const hasGroupScope = postes.some((poste) => poste.repartition_type === 'groupe');
  if (hasGroupScope) {
    const { data: addons } = await admin
      .from('copro_addons')
      .select('addon_key, status, current_period_end, cancel_at_period_end')
      .eq('copropriete_id', coproprieteId);
    if (!hasChargesSpecialesAddon(addons ?? [])) {
      return fail('Activez l’option Charges spéciales pour créer un appel ciblé par bâtiment ou groupe.', 403);
    }
  }

  const agResolutionId = typeof body.agResolutionId === 'string' && body.agResolutionId ? body.agResolutionId : null;
  if (agResolutionId && body.confirmerDoublon !== true) {
    const { count, error: doublonError } = await admin
      .from('appels_de_fonds')
      .select('id', { count: 'exact', head: true })
      .eq('copropriete_id', coproprieteId)
      .eq('ag_resolution_id', agResolutionId)
      .neq('statut', 'annulee');
    if (doublonError) return fail('La vérification des appels existants a échoué. Réessayez.', 500);
    if (count) {
      return NextResponse.json(
        { message: 'Des appels existent déjà pour ce vote : cochez la confirmation pour en créer d’autres.', code: 'APPELS_EXISTANTS' },
        { status: 409 },
      );
    }
  }

  const today = getParisDateInputValue(new Date().toISOString());
  const importPast = body.importPastAsPaid === true;
  const lots = hasGroupScope || importPast ? await fetchRepartitionLots(admin, coproprieteId) : [];
  const postesByVersement = versements.length > 1 ? splitPostesByVersements(postes, amounts) : [postes];

  const appels = [];
  for (const [index, versement] of versements.entries()) {
    const date = versement!.date as string;
    const rows = postesByVersement[index];
    const fondsTravaux = rows.filter(isFondsTravauxPoste).reduce((sum, poste) => sum + Math.round(poste.montant * 100), 0) / 100;
    const appel = {
      titre: versements.length > 1 ? `${titre} — ${index + 1}/${versements.length}` : titre,
      montant_total: amounts[index],
      montant_fonds_travaux: fondsTravaux,
      date_echeance: date,
      description: JSON.stringify(rows),
      ag_resolution_id: agResolutionId,
      type_appel: type,
      // Transmis seulement s'il diffère (colonne ajoutée par la migration 20270111).
      ...(exercice !== null && exercice !== Number(date.slice(0, 4)) ? { exercice } : {}),
    };
    const imported = importPast && date < today;
    if (imported || hasGroupScope) {
      const repartition = computeAppelLignes(appel, lots);
      if ('error' in repartition) return fail(repartition.error, 422);
      appels.push(imported ? { ...appel, lignes: repartition.lignes } : appel);
    } else {
      appels.push(appel);
    }
  }

  const { data: ids, error } = await admin.rpc('creer_appels', {
    p_user_id: user.id,
    p_copropriete_id: coproprieteId,
    p_appels: appels,
  });
  if (error) return appelRpcError(error);

  return NextResponse.json({ ids, count: appels.length }, { status: 201 });
}
