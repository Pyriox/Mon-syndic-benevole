// Photos d'incident : stockées hors du dossier de la copropriété (`incidents/{id}-{horodatage}.ext`),
// elles doivent être retirées explicitement, anciennes versions comprises.
import type { SupabaseClient } from '@supabase/supabase-js';

const BUCKET = 'documents';
const FOLDER = 'incidents';

export async function listIncidentPhotos(admin: SupabaseClient, incidentId: string): Promise<string[]> {
  const { data, error } = await admin.storage.from(BUCKET).list(FOLDER, { limit: 100, search: incidentId });
  if (error) throw new Error(`storage.list: ${error.message}`);
  return (data ?? [])
    .filter((entry) => entry.name.startsWith(`${incidentId}-`))
    .map((entry) => `${FOLDER}/${entry.name}`);
}

/** `keep` : chemin de la photo en cours, à conserver lors d'un remplacement. */
export async function removeIncidentPhotos(admin: SupabaseClient, incidentId: string, keep?: string): Promise<void> {
  const paths = (await listIncidentPhotos(admin, incidentId)).filter((path) => path !== keep);
  if (paths.length === 0) return;
  const { error } = await admin.storage.from(BUCKET).remove(paths);
  if (error) throw new Error(`storage.remove: ${error.message}`);
}
