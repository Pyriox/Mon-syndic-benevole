// ============================================================
// API Admin — Explorateur Supabase Storage (bucket : documents)
//
// GET  /api/admin/storage?coproId=xxx         → liste les fichiers
// DELETE /api/admin/storage?coproId=xxx&path=x → supprime un fichier
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/admin-request';
import { logAdminAction } from '@/lib/user-event-log';
import { isUuid } from '@/lib/api-body';
import { selectAll } from '@/lib/admin-query';
import { extractStoragePath } from '@/lib/storage-path';

const STORAGE_LIST_LIMIT = 200;

// ── GET : lister les fichiers d'une copropriété ───────────────
export async function GET(request: NextRequest) {
  const context = await getRequestAdmin();
  if (!context) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
  }
  const { admin } = context;

  const coproId = request.nextUrl.searchParams.get('coproId')?.trim() ?? '';
  if (!isUuid(coproId)) {
    return NextResponse.json({ error: 'coproId invalide' }, { status: 400 });
  }

  // limit + 1 pour détecter une troncature sans requête supplémentaire
  const { data, error } = await admin.storage
    .from('documents')
    .list(coproId, { limit: STORAGE_LIST_LIMIT + 1, sortBy: { column: 'created_at', order: 'desc' } });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const entries = (data ?? []).slice(0, STORAGE_LIST_LIMIT);
  const paths = entries.map((file) => `${coproId}/${file.name}`);
  // Une seule requête de signature ; un échec sur un fichier ne casse pas la liste
  const { data: signedList } = paths.length > 0
    ? await admin.storage.from('documents').createSignedUrls(paths, 3600)
    : { data: [] };
  const signedByPath = new Map((signedList ?? []).map((s) => [s.path, s.signedUrl]));

  const files = entries.map((file, index) => ({
    name: file.name,
    path: paths[index],
    size: file.metadata?.size ?? null,
    created_at: file.created_at ?? null,
    downloadUrl: signedByPath.get(paths[index]) ?? null,
  }));

  return NextResponse.json({ files, hasMore: (data?.length ?? 0) > STORAGE_LIST_LIMIT });
}

// ── DELETE : supprimer un fichier ─────────────────────────────
export async function DELETE(request: NextRequest) {
  const context = await getRequestAdmin();
  if (!context) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
  }
  const { user: requester, admin } = context;

  const coproId = request.nextUrl.searchParams.get('coproId')?.trim() ?? '';
  const safePath = request.nextUrl.searchParams.get('path')?.trim() ?? '';
  if (!isUuid(coproId) || !safePath) {
    return NextResponse.json({ error: 'coproId et path requis' }, { status: 400 });
  }

  // Le fichier doit appartenir au dossier de la copropriété ciblée, sans traversal
  const relative = safePath.slice(coproId.length + 1);
  if (
    !safePath.startsWith(`${coproId}/`) ||
    !relative ||
    relative.includes('..') ||
    relative.includes('\\') ||
    relative.split('/').some((segment) => !segment)
  ) {
    return NextResponse.json({ error: 'Chemin invalide' }, { status: 400 });
  }

  // Fiches « documents » qui pointent vers ce fichier (`url` = chemin, ou ancienne URL complète)
  const { data: rows, error: rowsError } = await selectAll<{ id: string; url: string | null }>((from, to) =>
    admin.from('documents').select('id, url').eq('copropriete_id', coproId).order('id').range(from, to),
  );
  if (rowsError) return NextResponse.json({ error: rowsError.message }, { status: 500 });
  const documentIds = rows.filter((row) => row.url && extractStoragePath(row.url) === safePath).map((row) => row.id);

  // Les fiches d'abord : si le Storage échoue ensuite, le fichier reste listé et la suppression est rejouable.
  if (documentIds.length > 0) {
    const { error: deleteError } = await admin.from('documents').delete().in('id', documentIds);
    if (deleteError) return NextResponse.json({ error: deleteError.message }, { status: 500 });
  }

  const { error } = await admin.storage.from('documents').remove([safePath]);

  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_document_deleted',
    label: error
      ? `Échec de suppression dans le Storage — ${safePath}`
      : `Document supprimé du Storage — ${safePath}`,
    severity: error ? 'error' : 'warning',
    coproprieteId: coproId,
    metadata: { filePath: safePath, coproId, documentIds },
  });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ success: true, removedDocuments: documentIds.length });
}
