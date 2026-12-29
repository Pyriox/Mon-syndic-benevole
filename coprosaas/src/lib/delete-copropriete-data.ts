// ============================================================
// Suppression définitive des données d'une copropriété (fichiers + base).
// Utilisée par la suppression demandée par le syndic et par les purges de rétention.
// Idempotente : en cas d'échec partiel, un nouvel appel reprend la suppression.
// ============================================================
import type { SupabaseClient } from '@supabase/supabase-js';
import { listIncidentPhotos } from './incident-photos';

const BUCKET = 'documents';
const PAGE_SIZE = 100;

type DbResult = { error: { message: string } | null };

function must(step: string, result: DbResult) {
  if (result.error) throw new Error(`${step}: ${result.error.message}`);
}

async function listStoragePaths(admin: SupabaseClient, prefix: string): Promise<string[]> {
  const paths: string[] = [];
  const pending = [prefix];

  while (pending.length > 0) {
    const dir = pending.pop() as string;
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await admin.storage.from(BUCKET).list(dir, { limit: PAGE_SIZE, offset });
      if (error) throw new Error(`storage.list: ${error.message}`);
      if (!data?.length) break;

      for (const entry of data) {
        const fullPath = `${dir}/${entry.name}`;
        // Les dossiers n'ont pas d'identifiant d'objet
        if (entry.id === null) pending.push(fullPath);
        else paths.push(fullPath);
      }
      if (data.length < PAGE_SIZE) break;
    }
  }

  return paths;
}

export async function deleteCoproprieteData(
  admin: SupabaseClient,
  coproId: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const incidents = await admin.from('incidents').select('id').eq('copropriete_id', coproId);
    must('select incidents', incidents);

    const paths = await listStoragePaths(admin, coproId);
    for (const incident of incidents.data ?? []) {
      paths.push(...await listIncidentPhotos(admin, incident.id as string));
    }
    for (let i = 0; i < paths.length; i += PAGE_SIZE) {
      const { error } = await admin.storage.from(BUCKET).remove(paths.slice(i, i + PAGE_SIZE));
      if (error) throw new Error(`storage.remove: ${error.message}`);
    }

    const [depenses, appels, ags] = await Promise.all([
      admin.from('depenses').select('id').eq('copropriete_id', coproId),
      admin.from('appels_de_fonds').select('id').eq('copropriete_id', coproId),
      admin.from('assemblees_generales').select('id').eq('copropriete_id', coproId),
    ]);
    must('select depenses', depenses);
    must('select appels', appels);
    must('select ags', ags);

    const depenseIds = (depenses.data ?? []).map((row) => row.id as string);
    const appelIds = (appels.data ?? []).map((row) => row.id as string);
    const agIds = (ags.data ?? []).map((row) => row.id as string);

    let resolutionIds: string[] = [];
    if (agIds.length > 0) {
      const resolutions = await admin.from('resolutions').select('id').in('ag_id', agIds);
      must('select resolutions', resolutions);
      resolutionIds = (resolutions.data ?? []).map((row) => row.id as string);
    }

    // Phase 1 : tables enfants
    const children = await Promise.all([
      depenseIds.length > 0
        ? admin.from('repartitions_depenses').delete().in('depense_id', depenseIds)
        : Promise.resolve({ error: null }),
      appelIds.length > 0
        ? admin.from('lignes_appels_de_fonds').delete().in('appel_de_fonds_id', appelIds)
        : Promise.resolve({ error: null }),
      resolutionIds.length > 0
        ? admin.from('resolutions').delete().in('id', resolutionIds)
        : Promise.resolve({ error: null }),
    ]);
    children.forEach((result, index) => must(`phase1[${index}]`, result));

    // Phase 2 : tables principales
    const mains = await Promise.all([
      admin.from('depenses').delete().eq('copropriete_id', coproId),
      admin.from('appels_de_fonds').delete().eq('copropriete_id', coproId),
      admin.from('assemblees_generales').delete().eq('copropriete_id', coproId),
      admin.from('incidents').delete().eq('copropriete_id', coproId),
      admin.from('documents').delete().eq('copropriete_id', coproId),
    ]);
    mains.forEach((result, index) => must(`phase2[${index}]`, result));

    must('coproprietaires', await admin.from('coproprietaires').delete().eq('copropriete_id', coproId));
    must('lots', await admin.from('lots').delete().eq('copropriete_id', coproId));
    must('coproprietes', await admin.from('coproprietes').delete().eq('id', coproId));

    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
