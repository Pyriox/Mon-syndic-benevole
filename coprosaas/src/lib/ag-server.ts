// ============================================================
// Contrôles et chargement communs aux routes « assemblées générales »
// ============================================================
import 'server-only';

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSubscribed } from '@/lib/subscription';
import { selectAll } from '@/lib/admin-query';
import { buildVotingContext, type PresenceLike, type ResultatVote, type VoteValue } from '@/lib/ag-votes';

type Admin = ReturnType<typeof createAdminClient>;

export interface AgRecord {
  id: string;
  copropriete_id: string;
  titre: string;
  date_ag: string;
  lieu: string | null;
  notes: string | null;
  statut: string;
  convocation_envoyee_le: string | null;
  convocation_recommandee_le: string | null;
  pv_envoye_le: string | null;
}

export interface CoproRecord {
  nom: string;
  adresse: string | null;
  code_postal: string | null;
  ville: string | null;
  syndic_id: string;
  plan: string | null;
}

export interface ResolutionRecord {
  id: string;
  numero: number;
  titre: string;
  description: string | null;
  majorite: string | null;
  statut: string;
  type_resolution: string | null;
  voix_pour: number | null;
  voix_contre: number | null;
  voix_abstention: number | null;
  budget_postes: { libelle: string; montant: number; categorie?: string | null; repartition_type?: string | null; repartition_cible?: string | null }[] | null;
  fonds_travaux_montant: number | null;
  montant_travaux: number | null;
  designation_resultats: { id: string; nom: string; prenom: string }[] | null;
  date_fin_mandat: string | null;
  resultat: ResultatVote | null;
}

export interface AgMembre {
  id: string;
  nom: string;
  email: string | null;
  user_id: string | null;
}

export interface AgContext {
  ag: AgRecord;
  copro: CoproRecord;
  resolutions: ResolutionRecord[];
  membres: AgMembre[];
  presences: PresenceLike[];
  votes: { resolution_id: string; coproprietaire_id: string; vote: VoteValue }[];
  voting: ReturnType<typeof buildVotingContext>;
}

export function nomCoproprietaire(c: { nom?: string | null; prenom?: string | null; raison_sociale?: string | null }): string {
  return c.raison_sociale?.trim() || `${c.prenom ?? ''} ${c.nom ?? ''}`.trim() || '-';
}

export async function loadAgContext(admin: Admin, agId: string): Promise<AgContext | null> {
  const { data: agRow, error: agError } = await admin
    .from('assemblees_generales')
    .select('*, coproprietes(nom, adresse, code_postal, ville, syndic_id, plan)')
    .eq('id', agId)
    .maybeSingle();
  if (agError) throw new Error(`Lecture de l'AG impossible : ${agError.message}`);
  if (!agRow) return null;
  const copro = (Array.isArray(agRow.coproprietes) ? agRow.coproprietes[0] : agRow.coproprietes) as CoproRecord | null;
  if (!copro) return null;

  const [resolutions, membres, lots, presences] = await Promise.all([
    admin.from('resolutions').select('*').eq('ag_id', agId).order('numero'),
    admin.from('coproprietaires').select('id, nom, prenom, raison_sociale, email, user_id').eq('copropriete_id', agRow.copropriete_id).order('nom'),
    admin.from('lots').select('coproprietaire_id, tantiemes').eq('copropriete_id', agRow.copropriete_id),
    admin.from('ag_presences').select('coproprietaire_id, statut, represente_par_id, represente_par_nom').eq('ag_id', agId),
  ]);
  const failed = [resolutions, membres, lots, presences].find((result) => result.error);
  if (failed?.error) throw new Error(`Lecture de l'AG impossible : ${failed.error.message}`);

  const resolutionIds = (resolutions.data ?? []).map((r) => r.id as string);
  const votes = resolutionIds.length > 0
    ? await selectAll<AgContext['votes'][number]>((from, to) => admin
      .from('votes_coproprietaires')
      .select('resolution_id, coproprietaire_id, vote')
      .in('resolution_id', resolutionIds)
      .order('resolution_id')
      .order('coproprietaire_id')
      .range(from, to))
    : { data: [], error: null };
  if (votes.error) throw new Error(`Lecture des votes impossible : ${votes.error.message}`);

  return {
    ag: agRow as unknown as AgRecord,
    copro,
    resolutions: (resolutions.data ?? []) as unknown as ResolutionRecord[],
    membres: (membres.data ?? []).map((m) => ({ id: m.id, nom: nomCoproprietaire(m), email: m.email, user_id: m.user_id })),
    presences: (presences.data ?? []) as PresenceLike[],
    votes: votes.data,
    voting: buildVotingContext(lots.data ?? []),
  };
}

/** Fiches du syndic lui-même : aucune ne peut recevoir de pouvoir. */
export async function syndicCoproprietaireIds(admin: Admin, coproprieteId: string, userId: string): Promise<string[]> {
  const { data } = await admin
    .from('coproprietaires')
    .select('id')
    .eq('copropriete_id', coproprieteId)
    .eq('user_id', userId);
  return (data ?? []).map((fiche) => fiche.id);
}

/** Vérifie la session, la propriété de la copropriété et, sauf exception, l'abonnement. */
export async function requireAgSyndic(agId: string, { abonnement = true } = {}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { response: NextResponse.json({ message: 'Non autorisé' }, { status: 401 }) };

  const admin = createAdminClient();
  const context = await loadAgContext(admin, agId);
  if (!context) return { response: NextResponse.json({ message: 'AG introuvable' }, { status: 404 }) };
  if (context.copro.syndic_id !== user.id) {
    return { response: NextResponse.json({ message: 'Accès refusé' }, { status: 403 }) };
  }
  if (abonnement && !isSubscribed(context.copro.plan)) {
    return { response: NextResponse.json({ message: 'Abonnement requis pour gérer les assemblées générales' }, { status: 403 }) };
  }
  return { user, admin, context };
}

const RPC_ERRORS: Record<string, [string, number]> = {
  AG_NOT_FOUND: ['AG introuvable.', 404],
  AG_ACCESS_DENIED: ['Accès refusé', 403],
  INVALID_STATUS: ["Cette action est impossible pour le statut actuel de l'assemblée.", 409],
  INVALID_INPUT: ['Les informations saisies sont invalides.', 400],
  RESOLUTION_NOT_FOUND: ['Résolution introuvable.', 404],
  VOTANT_ABSENT: ['Un vote concerne un copropriétaire absent. Actualisez la page.', 409],
  RESOLUTIONS_EN_ATTENTE: ['Toutes les résolutions doivent être votées ou reportées avant la clôture.', 409],
};

export function agRpcError(error: { message: string }): NextResponse {
  const known = Object.entries(RPC_ERRORS).find(([code]) => error.message.includes(code));
  if (known) return NextResponse.json({ message: known[1][0] }, { status: known[1][1] });
  console.error('[ag] échec de la transaction:', error.message);
  return NextResponse.json({ message: 'Opération impossible. Réessayez ou contactez le support.' }, { status: 500 });
}
