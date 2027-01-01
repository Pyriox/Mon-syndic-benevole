'use server';

import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { invalidateCoproprietairesCache } from '@/lib/cached-queries';
import { isSubscribed } from '@/lib/subscription';
import { anneeCourante, aujourdhuiParis } from '@/lib/exercice';
import { calculerMontantsRegularisation, calculPerime, regularisationVide } from '@/lib/regularisation-calcul';
import { chargerDonneesRegularisation } from '@/lib/regularisation-server';

export interface RegularisationResult {
  error?: string;
  exerciceId?: string;
}

type Client = Awaited<ReturnType<typeof createClient>>;
type Mode = 'en_attente' | 'imputation' | 'remboursement';

const MODES: Mode[] = ['en_attente', 'imputation', 'remboursement'];
const LECTURE_IMPOSSIBLE = 'Lecture des données impossible : aucun calcul n’a été enregistré. Réessayez.';

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');
  return { supabase, user };
}

// ── Helper : syndic de la copropriété, avec un abonnement actif ───────────────
async function verifierSyndic(supabase: Client, coproprieteId: string, userId: string): Promise<string | null> {
  const { data: copro } = await supabase
    .from('coproprietes')
    .select('id, plan')
    .eq('id', coproprieteId)
    .eq('syndic_id', userId)
    .maybeSingle();

  if (!copro) return 'Accès non autorisé';
  return isSubscribed(copro.plan) ? null : 'Abonnement requis pour gérer la régularisation.';
}

// ── Helper : exercice ouvert appartenant au syndic ────────────────────────────
async function chargerExerciceOuvert(supabase: Client, exerciceId: string, userId: string, messageCloture: string) {
  const { data: exercice } = await supabase
    .from('exercices')
    .select('id, statut, copropriete_id, annee, date_debut, date_fin')
    .eq('id', exerciceId)
    .single();

  if (!exercice) return { error: 'Accès non autorisé' };
  const refus = await verifierSyndic(supabase, exercice.copropriete_id, userId);
  if (refus) return { error: refus };
  if (exercice.statut === 'cloture') return { error: messageCloture };
  return { exercice: { ...exercice, annee: exercice.annee ?? Number(String(exercice.date_debut).slice(0, 4)) } };
}

// ── Créer l'exercice (ou retourner l'existant) ────────────────────────────────
export async function createExercice(data: {
  coproprieteId: string;
  annee: number;
}): Promise<RegularisationResult> {
  const { supabase, user } = await requireUser();

  const refus = await verifierSyndic(supabase, data.coproprieteId, user.id);
  if (refus) return { error: refus };

  if (!Number.isInteger(data.annee) || data.annee < 2000) return { error: 'Année invalide.' };
  if (data.annee >= anneeCourante()) {
    return {
      error: `La régularisation ${data.annee} n'est pas disponible avant le 1er janvier ${data.annee + 1}.`,
    };
  }

  const { data: existing, error: readError } = await supabase
    .from('exercices')
    .select('id')
    .eq('copropriete_id', data.coproprieteId)
    .eq('annee', data.annee)
    .maybeSingle();

  if (readError) return { error: LECTURE_IMPOSSIBLE };
  if (existing) return { exerciceId: existing.id };

  const { data: inserted, error } = await createAdminClient()
    .from('exercices')
    .insert({
      copropriete_id: data.coproprieteId,
      annee: data.annee,
      date_debut: `${data.annee}-01-01`,
      date_fin: `${data.annee}-12-31`,
      created_by: user.id,
    })
    .select('id')
    .single();

  if (error) return { error: error.message };
  revalidatePath('/regularisation');
  return { exerciceId: inserted.id };
}

// ── Calculer (ou recalculer) les lignes de régularisation ────────────────────
export async function calculerRegularisation(exerciceId: string): Promise<RegularisationResult> {
  const { supabase, user } = await requireUser();

  const { exercice, error: refus } = await chargerExerciceOuvert(supabase, exerciceId, user.id, 'Exercice clôturé — non modifiable.');
  if (!exercice) return { error: refus };

  // L'exercice doit être terminé (dates comparées à l'heure de Paris)
  if (aujourdhuiParis() <= exercice.date_fin) {
    const fin = exercice.date_fin.split('-').reverse().join('/');
    return { error: `L'exercice n'est pas encore achevé. La régularisation sera disponible après le ${fin}.` };
  }

  let montants;
  try {
    montants = calculerMontantsRegularisation(await chargerDonneesRegularisation(supabase, exercice), exercice.annee);
  } catch (error) {
    console.error('[regularisation] lecture impossible :', error);
    return { error: LECTURE_IMPOSSIBLE };
  }

  // Récupérer les soldes_reprise et modes existants pour les préserver
  const { data: existingLignes, error: lignesError } = await supabase
    .from('regularisation_lignes')
    .select('coproprietaire_id, solde_reprise, mode')
    .eq('exercice_id', exerciceId);
  if (lignesError) return { error: LECTURE_IMPOSSIBLE };

  const existing = new Map((existingLignes ?? []).map((l) => [l.coproprietaire_id, l]));
  const rows = montants.map((ligne) => ({
    exercice_id: exerciceId,
    ...ligne,
    solde_reprise: existing.get(ligne.coproprietaire_id)?.solde_reprise ?? 0,
    mode: existing.get(ligne.coproprietaire_id)?.mode ?? 'en_attente',
  }));

  if (rows.length > 0) {
    const { error } = await createAdminClient()
      .from('regularisation_lignes')
      .upsert(rows, { onConflict: 'exercice_id,coproprietaire_id' });
    if (error) return { error: error.message };
  }

  revalidatePath('/regularisation');
  return {};
}

async function modifierLigne(ligneId: string, values: { solde_reprise: number } | { mode: Mode }): Promise<RegularisationResult> {
  const { supabase, user } = await requireUser();

  // Vérifier accès + exercice non clôturé
  const { data: ligne } = await supabase
    .from('regularisation_lignes')
    .select('exercice_id')
    .eq('id', ligneId)
    .single();
  if (!ligne) return { error: 'Ligne introuvable' };

  const { exercice, error: refus } = await chargerExerciceOuvert(supabase, ligne.exercice_id, user.id, 'Exercice clôturé');
  if (!exercice) return { error: refus };

  const { error } = await createAdminClient()
    .from('regularisation_lignes')
    .update(values)
    .eq('id', ligneId)
    .eq('exercice_id', ligne.exercice_id);

  if (error) return { error: error.message };
  revalidatePath('/regularisation');
  return {};
}

// ── Mettre à jour le solde de reprise d'une ligne (positif = doit) ───────────
export async function updateSoldeReprise(
  ligneId: string,
  soldeReprise: number
): Promise<RegularisationResult> {
  if (!Number.isFinite(soldeReprise)) return { error: 'Montant invalide.' };
  return modifierLigne(ligneId, { solde_reprise: Math.round(soldeReprise * 100) / 100 });
}

// ── Mettre à jour le mode de règlement d'une ligne ───────────────────────────
export async function updateModeLigne(
  ligneId: string,
  mode: Mode
): Promise<RegularisationResult> {
  if (!MODES.includes(mode)) return { error: 'Mode de règlement invalide.' };
  return modifierLigne(ligneId, { mode });
}

// ── Clôturer définitivement un exercice ──────────────────────────────────────
// La fonction SQL ajoute la balance de chaque ligne au solde du copropriétaire
// (balance > 0 : il doit un complément ; balance < 0 : avoir).
export async function cloturerExercice(exerciceId: string): Promise<RegularisationResult> {
  const { supabase, user } = await requireUser();

  const { exercice, error: refus } = await chargerExerciceOuvert(supabase, exerciceId, user.id, 'Exercice déjà clôturé.');
  if (!exercice) return { error: refus };

  const { data: lignes, error: lignesError } = await supabase
    .from('regularisation_lignes')
    .select('coproprietaire_id, montant_appele, montant_reel, solde_reprise')
    .eq('exercice_id', exerciceId);
  if (lignesError) return { error: LECTURE_IMPOSSIBLE };

  if (!lignes?.length || regularisationVide(lignes)) {
    return { error: 'Rien à clôturer : calculez d’abord la régularisation d’un exercice comportant des appels ou des dépenses.' };
  }

  try {
    const actuels = calculerMontantsRegularisation(await chargerDonneesRegularisation(supabase, exercice), exercice.annee);
    if (calculPerime(lignes, actuels)) {
      return { error: 'Les appels, dépenses ou lots ont changé depuis le dernier calcul. Cliquez sur « Recalculer » et vérifiez avant de clôturer.' };
    }
  } catch (error) {
    console.error('[regularisation] vérification avant clôture impossible :', error);
    return { error: LECTURE_IMPOSSIBLE };
  }

  const admin = createAdminClient();
  const { error } = await admin.rpc('cloturer_regularisation_exercice', {
    p_exercice_id: exerciceId,
  });

  if (error) {
    if (error.message?.includes('EXERCICE_ALREADY_CLOSED_OR_MISSING')) {
      return { error: 'Exercice déjà clôturé ou introuvable.' };
    }
    if (error.message?.includes('REGULARISATION_VIDE')) {
      return { error: 'Rien à clôturer : cet exercice est vide.' };
    }
    return { error: error.message };
  }

  revalidatePath('/regularisation');
  revalidatePath('/coproprietaires');
  // La clôture modifie les soldes des copropriétaires
  invalidateCoproprietairesCache(exercice.copropriete_id);
  return {};
}
