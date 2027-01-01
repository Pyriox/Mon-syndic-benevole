// ============================================================
// API Route : Upload de document vers Supabase Storage
// Utilise le client admin (service role) pour contourner la RLS
// du bucket storage tout en vérifiant l'authentification.
// POST /api/upload-document
// - FormData { file, copropriete_id, nom, type, dossier_id?, coproprietaire_id? } (jusqu'à 4 Mo)
// - Au-delà, en JSON : { action: 'prepare', ... } donne un envoi direct signé,
//   puis { action: 'finalize', path, ... } vérifie le fichier et l'enregistre.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logEventForEmail } from '@/lib/user-event-log';
import { isSubscribed } from '@/lib/subscription';
import { rateLimit, getClientIp } from '@/lib/rate-limit';
import { hasMagicBytes } from '@/lib/utils-file';
import { buildCoproStorageDownloadHref, isCoproStoragePath } from '@/lib/storage-path';
import { DOCUMENT_MAX_BYTES, DOCUMENT_MIME_TO_EXT } from '@/lib/document-upload';
import { removeUnreferencedFiles } from '@/lib/document-storage';

type Admin = ReturnType<typeof createAdminClient>;

interface Fields {
  copropriete_id: string;
  nom: string;
  type: string;
  dossier_id: string | null;
  coproprietaire_id: string | null;
}

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

function readFields(source: Record<string, unknown>): Fields | null {
  const copropriete_id = text(source.copropriete_id);
  const nom = text(source.nom);
  const type = text(source.type);
  if (!copropriete_id || !nom || !type) return null;
  return {
    copropriete_id,
    nom,
    type,
    dossier_id: text(source.dossier_id),
    coproprietaire_id: text(source.coproprietaire_id),
  };
}

function fileError(fileType: string, size: number): NextResponse | null {
  if (!Object.hasOwn(DOCUMENT_MIME_TO_EXT, fileType)) return fail('Type de fichier non autorisé');
  if (!(size >= 0) || size > DOCUMENT_MAX_BYTES) return fail('Fichier trop volumineux (max 20 Mo)', 413);
  return null;
}

/** Copropriété du syndic, dossier et copropriétaire cohérents, abonnement actif. */
async function checkTarget(
  supabase: Awaited<ReturnType<typeof createClient>>,
  admin: Admin,
  userId: string,
  fields: Fields,
): Promise<NextResponse | null> {
  const { data: copro } = await supabase
    .from('coproprietes')
    .select('id, plan')
    .eq('id', fields.copropriete_id)
    .eq('syndic_id', userId)
    .maybeSingle();

  if (!copro) return fail('Accès refusé', 403);

  if (fields.dossier_id) {
    const { data: dossier } = await admin
      .from('document_dossiers')
      .select('id')
      .eq('id', fields.dossier_id)
      .eq('syndic_id', userId)
      .maybeSingle();

    if (!dossier) return fail('Dossier invalide pour cette copropriété.');
  }

  if (fields.coproprietaire_id) {
    const { data: coproprietaire } = await admin
      .from('coproprietaires')
      .select('id')
      .eq('id', fields.coproprietaire_id)
      .eq('copropriete_id', fields.copropriete_id)
      .maybeSingle();

    if (!coproprietaire) return fail('Copropriétaire invalide pour ce document.');
  }

  if (!isSubscribed((copro as { plan: string | null }).plan)) {
    return fail('Abonnement requis pour uploader des documents', 403);
  }
  return null;
}

function buildPath(fields: Fields, fileType: string): string {
  // Extension issue du MIME type (pas du nom de fichier) pour éviter le spoofing
  const safeName = (fields.nom
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9-_]/g, '')
    .slice(0, 100)
    || 'document');
  return `${fields.copropriete_id}/${Date.now()}-${safeName}.${DOCUMENT_MIME_TO_EXT[fileType]}`;
}

/** Enregistre la fiche, puis seulement retire l'ancien document homonyme du même dossier. */
async function register(
  admin: Admin,
  user: { id: string; email?: string },
  fields: Fields,
  path: string,
  size: number,
): Promise<NextResponse> {
  let previous: { id: string; url: string | null }[] = [];
  if (fields.dossier_id) {
    const query = admin
      .from('documents')
      .select('id, url')
      .eq('copropriete_id', fields.copropriete_id)
      .eq('dossier_id', fields.dossier_id)
      .eq('nom', fields.nom);
    const { data } = await (fields.coproprietaire_id
      ? query.eq('coproprietaire_id', fields.coproprietaire_id)
      : query.is('coproprietaire_id', null));
    previous = data ?? [];
  }

  const { error: dbError } = await admin.from('documents').insert({
    copropriete_id: fields.copropriete_id,
    dossier_id: fields.dossier_id,
    nom: fields.nom,
    type: fields.type,
    url: path,
    taille: size,
    uploaded_by: user.id,
    ...(fields.coproprietaire_id ? { coproprietaire_id: fields.coproprietaire_id } : {}),
  });

  if (dbError) {
    console.error('[upload-document] DB error:', dbError.message);
    await admin.storage.from('documents').remove([path]).catch((cleanupError) => {
      console.error('[upload-document] cleanup error:', cleanupError);
    });
    return fail("Erreur lors de l'enregistrement du document.", 500);
  }

  if (previous.length > 0) {
    const { error } = await admin.from('documents').delete().in('id', previous.map((d) => d.id));
    if (error) console.error('[upload-document] ancien document conservé:', error.message);
    else {
      await removeUnreferencedFiles(admin, fields.copropriete_id, previous.map((d) => d.url))
        .catch((cleanupError) => console.error('[upload-document] ancien fichier conservé:', cleanupError));
    }
  }

  if (user.email) {
    await logEventForEmail({
      email: user.email,
      userId: user.id,
      eventType: 'document_added',
      label: `Document ajouté : ${fields.nom}`,
      coproprieteId: fields.copropriete_id,
      metadata: {
        copropriete_id: fields.copropriete_id,
        dossier_id: fields.dossier_id,
        coproprietaire_id: fields.coproprietaire_id,
        storagePath: path,
        taille: size,
      },
    });
  }

  return NextResponse.json({
    url: buildCoproStorageDownloadHref(fields.copropriete_id, path),
    storagePath: path,
  });
}

export async function POST(req: NextRequest) {
  // 1. Vérification de l'authentification
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return fail('Non authentifié', 401);

  const isJson = req.headers.get('content-type')?.includes('application/json') ?? false;
  const source = isJson
    ? await req.json().catch(() => null) as Record<string, unknown> | null
    : await req.formData().then((form) => Object.fromEntries(form.entries()) as Record<string, unknown>).catch(() => null);
  if (!source) return fail('Requête invalide');
  const action = isJson ? source.action : 'upload';

  // 2. Rate limiting : 10 imports/minute par utilisateur
  const key = action === 'finalize' ? 'upload-finalize' : 'upload';
  if (!await rateLimit(`${key}:${user.id}:${getClientIp(req)}`, 10, 60_000)) {
    return fail('Trop de requêtes. Veuillez patienter.', 429);
  }

  const fields = readFields(source);
  if (!fields) return fail('Paramètres manquants');
  const admin = createAdminClient();
  const fileType = String(source.fileType ?? '');

  if (action === 'prepare') {
    const refused = fileError(fileType, Number(source.fileSize))
      ?? await checkTarget(supabase, admin, user.id, fields);
    if (refused) return refused;

    const { data, error } = await admin.storage.from('documents').createSignedUploadUrl(buildPath(fields, fileType));
    if (error || !data) {
      console.error('[upload-document] signed upload error:', error?.message);
      return fail("Erreur lors de la préparation de l'envoi.", 500);
    }
    return NextResponse.json({ path: data.path, token: data.token });
  }

  if (action === 'finalize') {
    const path = String(source.path ?? '');
    const refused = fileError(fileType, 0) ?? await checkTarget(supabase, admin, user.id, fields);
    if (refused) return refused;
    if (!isCoproStoragePath(path, fields.copropriete_id) || !path.endsWith(`.${DOCUMENT_MIME_TO_EXT[fileType]}`)) {
      return fail('Chemin invalide');
    }
    const { data: existing } = await admin.from('documents').select('id').eq('url', path).limit(1);
    if (existing?.length) return fail('Ce fichier est déjà enregistré.', 409);

    const { data: blob, error } = await admin.storage.from('documents').download(path);
    if (error || !blob) return fail("Le fichier n'a pas été reçu. Réessayez.", 422);

    // Le type servi au téléchargement est celui annoncé par le navigateur à l'envoi : il doit concorder.
    let invalid = fileError(fileType, blob.size)
      ?? (blob.type && blob.type.split(';')[0] !== fileType ? fail('Type de fichier non autorisé') : null);
    if (!invalid && !hasMagicBytes(await blob.arrayBuffer(), fileType)) {
      invalid = fail('Le contenu du fichier ne correspond pas au type déclaré');
    }
    if (invalid) {
      await admin.storage.from('documents').remove([path]);
      return invalid;
    }
    return register(admin, user, fields, path, blob.size);
  }

  if (action !== 'upload') return fail('Action inconnue');

  const file = source.file;
  if (!(file instanceof Blob)) return fail('Paramètres manquants');
  const refused = fileError(file.type, file.size) ?? await checkTarget(supabase, admin, user.id, fields);
  if (refused) return refused;

  const arrayBuffer = await file.arrayBuffer();

  // Validation des magic bytes (contenu réel vs type déclaré)
  if (!hasMagicBytes(arrayBuffer, file.type)) {
    return fail('Le contenu du fichier ne correspond pas au type déclaré');
  }

  const { data: uploadData, error: uploadError } = await admin.storage
    .from('documents')
    .upload(buildPath(fields, file.type), arrayBuffer, { contentType: file.type, cacheControl: '3600', upsert: false });

  if (uploadError) {
    console.error('[upload-document] Storage error:', uploadError.message);
    return fail("Erreur lors de l'upload du fichier.", 500);
  }

  return register(admin, user, fields, uploadData.path, file.size);
}
