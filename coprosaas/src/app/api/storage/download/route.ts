import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getCoproAccess, isPrivateToOthers } from '@/lib/document-access';
import { extractStoragePath, isCoproStoragePath, isSafeStoragePath } from '@/lib/storage-path';

const STORAGE_BUCKET = 'documents';
const INCIDENT_PHOTO_PATH = /^incidents\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-\d+\.[a-z]+$/i;

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });
  }

  const coproId = request.nextUrl.searchParams.get('coproId')?.trim();
  const rawPath = request.nextUrl.searchParams.get('path')?.trim();

  if (!coproId || !rawPath) {
    return NextResponse.json({ error: 'coproId et path requis' }, { status: 400 });
  }

  const storagePath = extractStoragePath(rawPath);
  if (!isSafeStoragePath(storagePath)) {
    return NextResponse.json({ error: 'Chemin invalide' }, { status: 400 });
  }

  const admin = createAdminClient();
  const { isSyndic, ficheIds } = await getCoproAccess(admin, coproId, user.id);
  if (!isSyndic && ficheIds.length === 0) {
    return NextResponse.json({ error: 'Accès refusé' }, { status: 403 });
  }

  // Le fichier doit appartenir à la copropriété dont l'accès vient d'être vérifié :
  // soit sous son préfixe `<coproId>/`, soit une photo d'incident rattachée à cette copropriété.
  const incidentPhoto = storagePath.match(INCIDENT_PHOTO_PATH);
  let belongsToCopro = isCoproStoragePath(storagePath, coproId);
  if (!belongsToCopro && incidentPhoto) {
    const { data: incident } = await admin
      .from('incidents')
      .select('id')
      .eq('id', incidentPhoto[1])
      .eq('copropriete_id', coproId)
      .maybeSingle();
    belongsToCopro = Boolean(incident);
  }
  if (!belongsToCopro || (!isSyndic && await isPrivateToOthers(admin, coproId, storagePath, ficheIds))) {
    return NextResponse.json({ error: 'Accès refusé' }, { status: 403 });
  }

  const { data: signed, error } = await admin.storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(storagePath, 3600);

  if (error || !signed?.signedUrl) {
    return NextResponse.json({ error: 'Impossible de générer un lien sécurisé.' }, { status: 500 });
  }

  return NextResponse.redirect(signed.signedUrl);
}