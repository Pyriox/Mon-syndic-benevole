// ============================================================
// API Admin — Explorateur Supabase Storage (bucket : documents)
//
// GET  /api/admin/storage?coproId=xxx         → liste les fichiers
// DELETE /api/admin/storage?coproId=xxx&path=x → supprime un fichier
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isAdminUser } from '@/lib/admin-config';
import { logAdminAction } from '@/lib/user-event-log';
import { isUuid } from '@/lib/api-body';

const STORAGE_LIST_LIMIT = 200;

async function checkAdmin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const admin = createAdminClient();
  return (await isAdminUser(user.id, admin)) ? user : null;
}

// ── GET : lister les fichiers d'une copropriété ───────────────
export async function GET(request: NextRequest) {
  const requester = await checkAdmin();
  if (!requester) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
  }

  const coproId = request.nextUrl.searchParams.get('coproId')?.trim() ?? '';
  if (!isUuid(coproId)) {
    return NextResponse.json({ error: 'coproId invalide' }, { status: 400 });
  }

  const admin = createAdminClient();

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
  const requester = await checkAdmin();
  if (!requester) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
  }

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

  const admin = createAdminClient();

  const { error } = await admin.storage.from('documents').remove([safePath]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_document_deleted',
    label: `Document supprimé du Storage — ${safePath}`,
    severity: 'warning',
    metadata: { filePath: safePath, coproId },
  });

  return NextResponse.json({ success: true });
}
