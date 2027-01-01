// DELETE /api/documents/[docId] — supprime la fiche puis le fichier du Storage.
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { removeUnreferencedFiles } from '@/lib/document-storage';

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ docId: string }> }) {
  const { docId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });

  const admin = createAdminClient();
  const { data: doc } = await admin.from('documents').select('id, url, copropriete_id').eq('id', docId).maybeSingle();
  if (!doc) return NextResponse.json({ error: 'Document introuvable' }, { status: 404 });

  const { data: copro } = await admin.from('coproprietes').select('id')
    .eq('id', doc.copropriete_id).eq('syndic_id', user.id).maybeSingle();
  if (!copro) return NextResponse.json({ error: 'Accès refusé' }, { status: 403 });

  const { error } = await admin.from('documents').delete().eq('id', docId);
  if (error) return NextResponse.json({ error: 'Suppression impossible.' }, { status: 500 });

  await removeUnreferencedFiles(admin, doc.copropriete_id, [doc.url])
    .catch((cleanupError) => console.error(`[documents/delete] fichier de ${docId} non supprimé :`, cleanupError));

  return NextResponse.json({ ok: true });
}
