import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { hasMagicBytes } from '@/lib/utils-file';
import { getCoproAccess } from '@/lib/document-access';
import { buildCoproStorageDownloadHref, extractStoragePath, isIncidentPhotoPath } from '@/lib/storage-path';
import { removeIncidentPhotos } from '@/lib/incident-photos';
import { isSubscribed } from '@/lib/subscription';
import { INCIDENT_PHOTO_MAX_BYTES } from '@/lib/incident-rules';

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

async function getAuthorizedIncident(incidentId: string, userId: string) {
  const admin = createAdminClient();

  const { data: incident } = await admin
    .from('incidents')
    .select('id, copropriete_id, photo_url, declare_par')
    .eq('id', incidentId)
    .maybeSingle();
  if (!incident) return { admin, incident: null, isSyndic: false };

  const { isSyndic, ficheIds } = await getCoproAccess(admin, incident.copropriete_id, userId);
  if (!isSyndic && ficheIds.length === 0) return { admin, incident: null, isSyndic: false };

  return { admin, incident, isSyndic };
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ incidentId: string }> }
) {
  const { incidentId } = await params;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Non autorisé' }, { status: 401 });

  const { admin, incident } = await getAuthorizedIncident(incidentId, user.id);
  if (!incident) return NextResponse.json({ error: 'Accès refusé' }, { status: 403 });
  if (!incident.photo_url) return NextResponse.json({ error: 'Photo introuvable' }, { status: 404 });

  const storagePath = extractStoragePath(incident.photo_url);
  if (!isIncidentPhotoPath(storagePath, incident.id)) {
    return NextResponse.json({ error: 'Accès refusé' }, { status: 403 });
  }

  const { data: signed, error } = await admin.storage.from('documents').createSignedUrl(storagePath, 3600);

  if (error || !signed?.signedUrl) {
    return NextResponse.json({ error: 'Impossible de générer un lien sécurisé.' }, { status: 500 });
  }

  return NextResponse.redirect(signed.signedUrl);
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ incidentId: string }> }
) {
  const { incidentId } = await params;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Non autorisé' }, { status: 401 });

  const { admin, incident, isSyndic } = await getAuthorizedIncident(incidentId, user.id);
  if (!incident) return NextResponse.json({ error: 'Accès refusé' }, { status: 403 });
  // Seuls le syndic et le déclarant peuvent remplacer la photo d'un incident
  if (!isSyndic && incident.declare_par !== user.id) {
    return NextResponse.json({ error: 'Accès refusé' }, { status: 403 });
  }

  const { data: copro } = await admin.from('coproprietes').select('plan').eq('id', incident.copropriete_id).maybeSingle();
  if (!isSubscribed(copro?.plan)) {
    return NextResponse.json({ error: 'Abonnement requis pour joindre une photo.' }, { status: 403 });
  }

  // Lire la pièce jointe
  const formData = await req.formData();
  const file = formData.get('file') as File | null;
  if (!file) return NextResponse.json({ error: 'Fichier manquant' }, { status: 400 });
  if (!ALLOWED_TYPES.includes(file.type)) {
    return NextResponse.json({ error: 'Format non supporté. Utilisez JPEG, PNG, WebP ou GIF.' }, { status: 415 });
  }
  if (file.size > INCIDENT_PHOTO_MAX_BYTES) {
    return NextResponse.json({ error: 'Image trop volumineuse (max 4 Mo).' }, { status: 413 });
  }

  // Upload vers le bucket documents
  const ext = file.type === 'image/jpeg' ? 'jpg' : file.type.split('/')[1];
  const storagePath = `incidents/${incidentId}-${Date.now()}.${ext}`;
  const arrayBuffer = await file.arrayBuffer();

  if (!hasMagicBytes(arrayBuffer, file.type)) {
    return NextResponse.json({ error: 'Le contenu du fichier ne correspond pas au format déclaré.' }, { status: 400 });
  }

  const { data: upload, error: uploadError } = await admin.storage
    .from('documents')
    .upload(storagePath, arrayBuffer, { contentType: file.type, upsert: true });

  if (uploadError) {
    return NextResponse.json({ error: 'Erreur lors de l\'upload.' }, { status: 500 });
  }

  // Mettre à jour l'incident
  const { error: updateError } = await admin.from('incidents').update({ photo_url: upload.path }).eq('id', incidentId);
  if (updateError) {
    return NextResponse.json({ error: 'Erreur lors de l\'enregistrement de la photo.' }, { status: 500 });
  }

  await removeIncidentPhotos(admin, incident.id, upload.path)
    .catch((err) => console.error(`[incidents/photo] ancienne photo de ${incidentId} non supprimée :`, err));

  return NextResponse.json({ url: buildCoproStorageDownloadHref(incident.copropriete_id, upload.path) });
}
