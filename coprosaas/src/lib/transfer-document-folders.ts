// Les dossiers de documents appartiennent à un compte (syndic_id), pas à une copropriété.
// Au transfert, les dossiers utilisés par la copropriété sont recréés chez le nouveau
// syndic (ou fusionnés avec les siens de même nom) et les documents y sont déplacés.
import type { SupabaseClient } from '@supabase/supabase-js';

type Folder = { id: string; nom: string; parent_id: string | null; is_default?: boolean | null; couleur?: string | null };

const PAGE_SIZE = 1000;

async function usedFolderIds(admin: SupabaseClient, coproId: string) {
  const ids = new Set<string>();
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await admin
      .from('documents')
      .select('id, dossier_id')
      .eq('copropriete_id', coproId)
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`documents: ${error.message}`);
    for (const doc of data ?? []) if (doc.dossier_id) ids.add(doc.dossier_id as string);
    if ((data?.length ?? 0) < PAGE_SIZE) return ids;
  }
}

async function foldersOf(admin: SupabaseClient, userId: string): Promise<Folder[]> {
  const folders: Folder[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await admin
      .from('document_dossiers')
      .select('*')
      .eq('syndic_id', userId)
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`document_dossiers: ${error.message}`);
    folders.push(...((data ?? []) as Folder[]));
    if ((data?.length ?? 0) < PAGE_SIZE) return folders;
  }
}

/** Retourne une fonction qui annule le déplacement. */
export async function moveDocumentFolders(
  admin: SupabaseClient,
  coproId: string,
  fromUserId: string,
  toUserId: string,
): Promise<() => Promise<void>> {
  const used = await usedFolderIds(admin, coproId);
  const moved: Array<{ from: string; to: string }> = [];
  const undo = async () => {
    for (const { from, to } of [...moved].reverse()) {
      const { error } = await admin.from('documents').update({ dossier_id: from }).eq('copropriete_id', coproId).eq('dossier_id', to);
      if (error) console.error('[transfert] Annulation du déplacement impossible', from, error.message);
    }
  };
  if (used.size === 0) return undo;

  const source = new Map((await foldersOf(admin, fromUserId)).map((folder) => [folder.id, folder]));
  const target = await foldersOf(admin, toUserId);
  const mapping = new Map<string, string>();

  const resolve = async (id: string, depth = 0): Promise<string | null> => {
    const known = mapping.get(id);
    if (known) return known;
    const folder = source.get(id);
    if (!folder || depth > 10) return null;
    const parentId = folder.parent_id ? await resolve(folder.parent_id, depth + 1) : null;
    let match = target.find((candidate) => candidate.nom === folder.nom && (candidate.parent_id ?? null) === parentId);
    if (!match) {
      const { data, error } = await admin
        .from('document_dossiers')
        .insert({
          nom: folder.nom,
          syndic_id: toUserId,
          parent_id: parentId,
          is_default: folder.is_default ?? false,
          ...(folder.couleur ? { couleur: folder.couleur } : {}),
        })
        .select('id')
        .single();
      if (error || !data) throw new Error(`document_dossiers: ${error?.message ?? 'création impossible'}`);
      match = { id: data.id as string, nom: folder.nom, parent_id: parentId };
      target.push(match);
    }
    mapping.set(id, match.id);
    return match.id;
  };

  try {
    for (const folderId of used) {
      const newId = await resolve(folderId);
      if (!newId || newId === folderId) continue;
      const { error } = await admin.from('documents').update({ dossier_id: newId }).eq('copropriete_id', coproId).eq('dossier_id', folderId);
      if (error) throw new Error(`documents: ${error.message}`);
      moved.push({ from: folderId, to: newId });
    }
  } catch (err) {
    await undo();
    throw err;
  }
  return undo;
}
