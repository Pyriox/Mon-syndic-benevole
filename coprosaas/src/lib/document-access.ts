// Droits de lecture d'un fichier du bucket « documents », communs aux routes de téléchargement.
import 'server-only';

import type { createAdminClient } from '@/lib/supabase/admin';
import { selectAll } from '@/lib/admin-query';
import { extractStoragePath } from '@/lib/storage-path';

type Admin = ReturnType<typeof createAdminClient>;

export async function getCoproAccess(admin: Admin, coproId: string, userId: string) {
  const [{ data: asSyndic }, { data: fiches }] = await Promise.all([
    admin.from('coproprietes').select('id').eq('id', coproId).eq('syndic_id', userId).maybeSingle(),
    // Un même compte peut avoir plusieurs fiches (en propre et via une société).
    admin.from('coproprietaires').select('id').eq('copropriete_id', coproId).eq('user_id', userId),
  ]);
  return { isSyndic: Boolean(asSyndic), ficheIds: ((fiches ?? []) as { id: string }[]).map((f) => f.id) };
}

/** Vrai si le fichier est un document individuel d'un autre copropriétaire. */
export async function isPrivateToOthers(admin: Admin, coproId: string, storagePath: string, ficheIds: string[]): Promise<boolean> {
  const { data, error } = await selectAll<{ url: string | null; coproprietaire_id: string | null }>((from, to) =>
    admin
      .from('documents')
      .select('url, coproprietaire_id')
      .eq('copropriete_id', coproId)
      .not('coproprietaire_id', 'is', null)
      .order('id')
      .range(from, to));
  if (error) throw new Error(`Lecture des documents impossible : ${error.message}`);
  return data.some((doc) => !ficheIds.includes(doc.coproprietaire_id as string)
    && extractStoragePath(doc.url ?? '') === storagePath);
}
