// DELETE /api/documents/dossiers/[dossierId]?coproId=…
// Sous-dossier : supprime son contenu (fiches et fichiers).
// Dossier racine : ses documents sont conservés et reviennent à la racine.
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { selectAll } from '@/lib/admin-query';
import { removeUnreferencedFiles } from '@/lib/document-storage';

const CHUNK = 200;
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ dossierId: string }> }) {
  const { dossierId } = await params;
  const coproId = req.nextUrl.searchParams.get('coproId') ?? '';
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return fail('Non authentifié', 401);

  const admin = createAdminClient();
  const [{ data: copro }, { data: dossiers, error: dossiersError }] = await Promise.all([
    admin.from('coproprietes').select('id').eq('id', coproId).eq('syndic_id', user.id).maybeSingle(),
    selectAll<{ id: string; parent_id: string | null; is_default: boolean }>((from, to) =>
      admin.from('document_dossiers').select('id, parent_id, is_default').eq('syndic_id', user.id).order('id').range(from, to)),
  ]);
  if (!copro) return fail('Accès refusé', 403);
  if (dossiersError) return fail('Suppression impossible.', 500);

  const dossier = dossiers.find((d) => d.id === dossierId);
  if (!dossier) return fail('Dossier introuvable', 404);
  if (dossier.is_default) return fail('Ce dossier permanent ne peut pas être supprimé.', 403);

  const tree = [dossierId];
  for (let i = 0; i < tree.length; i++) {
    tree.push(...dossiers.filter((d) => d.parent_id === tree[i] && !tree.includes(d.id)).map((d) => d.id));
  }

  const { data: docs, error: docsError } = await selectAll<{ id: string; url: string | null; copropriete_id: string }>((from, to) =>
    admin.from('documents').select('id, url, copropriete_id').in('dossier_id', tree).order('id').range(from, to));
  if (docsError) return fail('Suppression impossible.', 500);

  const keepDocuments = !dossier.parent_id;
  if (!keepDocuments && docs.some((d) => d.copropriete_id !== coproId)) {
    return fail("Ce dossier contient aussi des documents d'une autre copropriété. Sélectionnez-la pour les supprimer d'abord.", 409);
  }

  for (let i = 0; i < docs.length; i += CHUNK) {
    const ids = docs.slice(i, i + CHUNK).map((d) => d.id);
    const { error } = keepDocuments
      ? await admin.from('documents').update({ dossier_id: null }).in('id', ids)
      : await admin.from('documents').delete().in('id', ids);
    if (error) return fail('Suppression impossible.', 500);
  }

  // Les sous-dossiers d'abord.
  for (const id of [...tree].reverse()) {
    const { error } = await admin.from('document_dossiers').delete().eq('id', id);
    if (error) return fail('Suppression impossible.', 500);
  }

  if (!keepDocuments) {
    await removeUnreferencedFiles(admin, coproId, docs.map((d) => d.url))
      .catch((cleanupError) => console.error(`[documents/dossiers] fichiers de ${dossierId} non supprimés :`, cleanupError));
  }

  return NextResponse.json({ ok: true });
}
