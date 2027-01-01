const DOCUMENTS_BUCKET = 'documents';
const PUBLIC_PATH_MARKER = `/storage/v1/object/public/${DOCUMENTS_BUCKET}/`;
const SIGNED_PATH_MARKER = `/storage/v1/object/sign/${DOCUMENTS_BUCKET}/`;

export function extractStoragePath(value: string): string {
  const trimmed = value.trim();

  try {
    const parsed = new URL(trimmed, 'http://local.test');
    const proxyPath = parsed.searchParams.get('path');
    if (proxyPath?.trim()) {
      return proxyPath.trim();
    }
  } catch {
    // Continue with marker-based extraction below.
  }

  for (const marker of [PUBLIC_PATH_MARKER, SIGNED_PATH_MARKER]) {
    const index = trimmed.indexOf(marker);
    if (index !== -1) {
      // Les anciennes URL complètes sont encodées : décodées avant tout contrôle.
      return safeDecode(trimmed.slice(index + marker.length).split('?')[0] ?? '');
    }
  }

  return trimmed.split('?')[0] ?? '';
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Refuse tout chemin que Storage pourrait réinterpréter (encodage, antislash,
 * caractères de contrôle, segments « . » et « .. »).
 */
export function isSafeStoragePath(path: string): boolean {
  if (!path || /[%\\?#\u0000-\u001f\u007f-\u009f]/.test(path)) return false;
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

export function isCoproStoragePath(path: string, coproId: string): boolean {
  return isSafeStoragePath(path) && path.startsWith(`${coproId}/`);
}

export function isIncidentPhotoPath(path: string, incidentId: string): boolean {
  return isSafeStoragePath(path) && path.startsWith(`incidents/${incidentId}-`) && path.split('/').length === 2;
}

export function buildCoproStorageDownloadHref(coproId: string, storageValue: string): string {
  const path = extractStoragePath(storageValue);
  const params = new URLSearchParams({ coproId, path });
  return `/api/storage/download?${params.toString()}`;
}

export function extractStorageBasename(storageValue: string): string {
  const path = extractStoragePath(storageValue);
  return safeDecode(path.split('/').pop() ?? 'fichier');
}