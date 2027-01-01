// Suppression des fichiers du Storage quand leur fiche disparaît.
import 'server-only';

import type { createAdminClient } from '@/lib/supabase/admin';
import { selectAll } from '@/lib/admin-query';
import { extractStoragePath, isCoproStoragePath } from '@/lib/storage-path';

type Admin = ReturnType<typeof createAdminClient>;

/** Chemins encore utilisés par un document, un devis de résolution ou un justificatif de dépense. */
async function referencedPaths(admin: Admin, coproId: string): Promise<Set<string>> {
  const results = await Promise.all([
    selectAll<{ url: string | null }>((from, to) =>
      admin.from('documents').select('url').eq('copropriete_id', coproId).order('id').range(from, to)),
    selectAll<{ devis_url: string | null }>((from, to) =>
      admin.from('resolutions').select('devis_url, assemblees_generales!inner(copropriete_id)')
        .eq('assemblees_generales.copropriete_id', coproId).not('devis_url', 'is', null).order('id').range(from, to)),
    selectAll<{ piece_jointe_url: string | null }>((from, to) =>
      admin.from('depenses').select('piece_jointe_url').eq('copropriete_id', coproId)
        .not('piece_jointe_url', 'is', null).order('id').range(from, to)),
  ]);
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message);

  const [documents, resolutions, depenses] = results;
  return new Set([
    ...(documents.data as { url: string | null }[]).map((d) => d.url),
    ...(resolutions.data as { devis_url: string | null }[]).map((r) => r.devis_url),
    ...(depenses.data as { piece_jointe_url: string | null }[]).map((d) => d.piece_jointe_url),
  ].filter((value): value is string => Boolean(value)).map(extractStoragePath));
}

/**
 * À appeler après la suppression des lignes. Seuls les fichiers de la copropriété
 * qui ne sont plus référencés nulle part sont retirés.
 */
export async function removeUnreferencedFiles(admin: Admin, coproId: string, urls: (string | null)[]): Promise<void> {
  const candidates = [...new Set(urls.filter(Boolean).map((url) => extractStoragePath(url as string)))]
    .filter((path) => isCoproStoragePath(path, coproId));
  if (candidates.length === 0) return;

  const referenced = await referencedPaths(admin, coproId);
  const orphans = candidates.filter((path) => !referenced.has(path));
  for (let i = 0; i < orphans.length; i += 100) {
    const { error } = await admin.storage.from('documents').remove(orphans.slice(i, i + 100));
    if (error) throw new Error(`storage.remove: ${error.message}`);
  }
}
