'use server';

// La RLS ne permet pas à un copropriétaire de modifier sa fiche : l'écriture passe
// par le serveur, limitée à ses propres fiches et aux seuls champs d'identité.
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { invalidateCoproprietairesCache } from '@/lib/cached-queries';

const IDENTITY_FIELDS = [
  'nom', 'prenom', 'raison_sociale', 'telephone', 'adresse', 'complement_adresse', 'code_postal', 'ville',
] as const;

export type IdentityValues = Partial<Record<(typeof IDENTITY_FIELDS)[number], string | null>>;

type Fiche = { id: string; copropriete_id: string; user_id: string | null; email: string | null };

const FAILED = 'Enregistrement impossible. Réessayez dans quelques instants.';

function sanitize(values: IdentityValues) {
  return Object.fromEntries(
    IDENTITY_FIELDS
      .filter((field) => values[field] !== undefined)
      .map((field) => [field, String(values[field] ?? '').trim().slice(0, 200) || null]),
  );
}

export async function saveMyIdentity(input: {
  ficheId?: string | null;
  coproprieteId?: string | null;
  values: IdentityValues;
}): Promise<{ error?: string; ficheId?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'Votre session a expiré. Reconnectez-vous.' };

  const values = sanitize(input.values);
  const email = user.email?.trim().toLowerCase() ?? '';
  const admin = createAdminClient();
  let coproprieteId: string;
  let ficheId: string;

  if (input.ficheId) {
    const { data } = await admin
      .from('coproprietaires')
      .select('id, copropriete_id, user_id, email')
      .eq('id', input.ficheId)
      .maybeSingle();
    const fiche = data as Fiche | null;
    const isMine = fiche && (fiche.user_id === user.id
      || (!fiche.user_id && Boolean(email) && fiche.email?.trim().toLowerCase() === email));
    if (!fiche || !isMine) return { error: 'Accès non autorisé' };

    const { error } = await admin.from('coproprietaires').update(values).eq('id', fiche.id);
    if (error) return { error: FAILED };
    coproprieteId = fiche.copropriete_id;
    ficheId = fiche.id;
  } else {
    // Seul le syndic peut créer sa propre fiche
    const { data: copro } = await admin
      .from('coproprietes')
      .select('id')
      .eq('id', input.coproprieteId ?? '')
      .eq('syndic_id', user.id)
      .maybeSingle();
    if (!copro) return { error: 'Aucune fiche à votre nom : demandez à votre syndic de vous ajouter.' };

    const { data: created, error } = await admin
      .from('coproprietaires')
      .insert({ ...values, copropriete_id: copro.id, user_id: user.id, email, solde: 0 })
      .select('id')
      .single();
    if (error || !created) return { error: FAILED };
    coproprieteId = copro.id;
    ficheId = created.id;
  }

  invalidateCoproprietairesCache(coproprieteId);
  revalidatePath('/profil');
  revalidatePath('/coproprietaires');
  return { ficheId };
}
