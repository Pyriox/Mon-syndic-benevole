// ============================================================
// GET /api/documents/[docId]/download
// Génère une signed URL Supabase Storage valide 1h et redirige.
// Vérifie que l'utilisateur connecté a bien accès à la copropriété
// propriétaire du document avant de servir le fichier.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getCoproAccess } from '@/lib/document-access';
import { extractStoragePath, isCoproStoragePath } from '@/lib/storage-path';

const STORAGE_BUCKET = 'documents';

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ docId: string }> }
) {
  const { docId } = await params;

  // 1. Authentification
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });
  }

  // 2. Récupération du document et vérification d'accès
  const { data: doc } = await supabase
    .from('documents')
    .select('id, url, copropriete_id, nom, coproprietaire_id')
    .eq('id', docId)
    .maybeSingle();

  if (!doc) {
    return NextResponse.json({ error: 'Document introuvable' }, { status: 404 });
  }

  // 3. Vérification que l'utilisateur a accès à cette copropriété
  const admin = createAdminClient();
  const { isSyndic, ficheIds } = await getCoproAccess(admin, doc.copropriete_id, user.id);
  const isAllowedOwner = doc.coproprietaire_id
    ? ficheIds.includes(doc.coproprietaire_id)
    : ficheIds.length > 0;

  if (!isSyndic && !isAllowedOwner) {
    return NextResponse.json({ error: 'Accès refusé' }, { status: 403 });
  }

  // 4. Génération de la signed URL (1 heure)
  // L'adresse enregistrée ne doit jamais désigner le fichier d'une autre copropriété.
  const storagePath = extractStoragePath(doc.url);
  if (!isCoproStoragePath(storagePath, doc.copropriete_id)) {
    return NextResponse.json({ error: 'Accès refusé' }, { status: 403 });
  }

  const { data: signed, error: signError } = await admin.storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(storagePath, 3600);

  if (signError || !signed?.signedUrl) {
    console.error('[documents/download] signed URL error:', signError?.message ?? 'missing signed URL');
    return NextResponse.json(
      { error: 'Impossible de générer un lien de téléchargement sécurisé.' },
      { status: 500 },
    );
  }

  return NextResponse.redirect(signed.signedUrl);
}
