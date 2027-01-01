// Règles d'import de documents, communes au navigateur et à /api/upload-document.
import { createClient } from '@/lib/supabase/lazy-client';

export const DOCUMENT_MAX_BYTES = 20 * 1024 * 1024;
/** Au-delà, l'hébergeur refuse le corps de la requête (4,5 Mo) : envoi direct au stockage. */
export const DIRECT_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;

export const DOCUMENT_MIME_TO_EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'text/plain': 'txt',
  'text/csv': 'csv',
};

export interface DocumentUploadFields {
  copropriete_id: string;
  nom: string;
  type: string;
  dossier_id?: string | null;
  coproprietaire_id?: string | null;
}

export type DocumentUploadResult =
  | { ok: true; url: string; storagePath: string }
  | { ok: false; error: string };

async function readResult(res: Response): Promise<Record<string, string>> {
  const json = await res.json().catch(() => null) as Record<string, string> | null;
  if (!res.ok) throw new Error(json?.error ?? (res.status === 413 ? 'Fichier trop volumineux.' : 'Erreur lors de l\'import.'));
  return json ?? {};
}

const postJson = (body: Record<string, unknown>) => fetch('/api/upload-document', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/** Ne lève jamais : le formulaire appelant peut toujours sortir de son état de chargement. */
export async function uploadDocument(file: File, fields: DocumentUploadFields): Promise<DocumentUploadResult> {
  if (file.size > DOCUMENT_MAX_BYTES) return { ok: false, error: 'Fichier trop volumineux (max 20 Mo).' };
  if (!DOCUMENT_MIME_TO_EXT[file.type]) return { ok: false, error: 'Type de fichier non autorisé.' };

  try {
    if (file.size <= DIRECT_UPLOAD_MAX_BYTES) {
      const form = new FormData();
      form.append('file', file);
      for (const [key, value] of Object.entries(fields)) if (value) form.append(key, value);
      const json = await readResult(await fetch('/api/upload-document', { method: 'POST', body: form }));
      return { ok: true, url: json.url, storagePath: json.storagePath };
    }

    const meta = { ...fields, fileType: file.type, fileSize: file.size };
    const { path, token } = await readResult(await postJson({ action: 'prepare', ...meta }));
    const { error } = await createClient().storage.from('documents')
      .uploadToSignedUrl(path, token, file, { contentType: file.type });
    if (error) return { ok: false, error: `Envoi du fichier refusé : ${error.message}` };
    const json = await readResult(await postJson({ action: 'finalize', path, ...meta }));
    return { ok: true, url: json.url, storagePath: json.storagePath };
  } catch (error) {
    const message = error instanceof TypeError ? 'Erreur réseau. Réessayez.' : (error as Error).message;
    return { ok: false, error: message };
  }
}
