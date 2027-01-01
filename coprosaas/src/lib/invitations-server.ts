// ============================================================
// Règles d'utilisation d'une invitation (serveur uniquement).
//
// Une invitation n'est utilisable que si elle est « en_attente », non expirée,
// et si une fiche copropriétaire porte toujours la même adresse : changer l'e-mail
// d'une fiche ou la supprimer révoque donc le lien.
// ============================================================
import type { SupabaseClient } from '@supabase/supabase-js';

export type Invitation = {
  email: string;
  copropriete_id: string;
  statut: string;
  expires_at: string;
};

export type InvitationFiche = { id: string; prenom: string | null; nom: string | null; user_id: string | null };

export type InvitationCheck =
  | { ok: true; invitation: Invitation; fiches: InvitationFiche[] }
  | { ok: false; status: number; error: string; invitation?: Invitation };

const REVOKED_MESSAGE = 'Cette invitation a été annulée. Demandez un nouveau lien à votre syndic.';

/** `ilike` sans joker : comparaison d'adresses insensible à la casse. */
export function exactEmailPattern(email: string): string {
  return email.trim().replace(/[\\%_]/g, '\\$&');
}

export async function findFichesByEmail(admin: SupabaseClient, coproprieteId: string, email: string) {
  const { data, error } = await admin
    .from('coproprietaires')
    .select('id, prenom, nom, user_id')
    .eq('copropriete_id', coproprieteId)
    .ilike('email', exactEmailPattern(email));
  if (error) throw new Error(`coproprietaires: ${error.message}`);
  return (data ?? []) as InvitationFiche[];
}

export async function checkInvitation(admin: SupabaseClient, token: string): Promise<InvitationCheck> {
  const { data } = await admin
    .from('invitations')
    .select('email, copropriete_id, statut, expires_at')
    .eq('token', token)
    .maybeSingle();
  const invitation = data as Invitation | null;

  if (!invitation) return { ok: false, status: 404, error: "Lien d'invitation introuvable ou invalide" };
  const refused = (error: string) => ({ ok: false as const, status: 410, error, invitation });
  if (invitation.statut === 'acceptee') return refused('Ce lien a déjà été utilisé');
  if (invitation.statut !== 'en_attente') return refused(REVOKED_MESSAGE);
  if (new Date(invitation.expires_at) < new Date()) return refused('Ce lien est invalide ou a expiré.');

  const fiches = await findFichesByEmail(admin, invitation.copropriete_id, invitation.email);
  if (fiches.length === 0) return refused(REVOKED_MESSAGE);

  return { ok: true, invitation, fiches };
}

/** Rattache au compte toutes les fiches libres portant l'adresse invitée (ex. en nom propre et en SCI). */
export async function linkFiches(admin: SupabaseClient, invitation: Invitation, userId: string): Promise<number> {
  const { data, error } = await admin
    .from('coproprietaires')
    .update({ user_id: userId })
    .eq('copropriete_id', invitation.copropriete_id)
    .ilike('email', exactEmailPattern(invitation.email))
    .is('user_id', null)
    .select('id');
  if (error) throw new Error(`coproprietaires: ${error.message}`);
  return data?.length ?? 0;
}

/** Annule les liens en attente d'une adresse qu'aucune fiche de la copropriété ne porte plus. */
export async function revokeOrphanInvitations(admin: SupabaseClient, coproprieteId: string, email: string) {
  if ((await findFichesByEmail(admin, coproprieteId, email)).length > 0) return;
  const { error } = await admin
    .from('invitations')
    .update({ statut: 'annulee' })
    .eq('copropriete_id', coproprieteId)
    .ilike('email', exactEmailPattern(email))
    .eq('statut', 'en_attente');
  if (error) console.error('[invitations] Révocation impossible', error.message);
}
