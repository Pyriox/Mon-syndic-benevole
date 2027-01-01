// ============================================================
// Lecture complète des données d'une régularisation.
// Toute erreur interrompt le calcul : une lecture manquée ne vaut pas zéro.
// ============================================================
import type { createClient } from '@/lib/supabase/server';
import { STATUTS_APPEL_EMIS, type DonneesRegularisation } from '@/lib/regularisation-calcul';
import { exerciceAppel } from '@/lib/exercice';

// En dessous de la limite de lignes par requête de Supabase (1 000 par défaut).
const PAGE = 500;
const ID_CHUNK = 100;

type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

async function fetchAll<T>(page: (from: number, to: number) => Page<T>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < PAGE) return rows;
  }
}

async function fetchByIds<T>(ids: string[], page: (chunk: string[], from: number, to: number) => Page<T>): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const chunk = ids.slice(i, i + ID_CHUNK);
    rows.push(...await fetchAll<T>((from, to) => page(chunk, from, to)));
  }
  return rows;
}

export async function chargerDonneesRegularisation(
  supabase: Awaited<ReturnType<typeof createClient>>,
  exercice: { copropriete_id: string; annee: number; date_debut: string; date_fin: string },
): Promise<DonneesRegularisation> {
  const coproId = exercice.copropriete_id;

  const [coproprietaires, lots, tousAppels, depenses] = await Promise.all([
    fetchAll<DonneesRegularisation['coproprietaires'][number]>((from, to) => supabase
      .from('coproprietaires').select('id').eq('copropriete_id', coproId).order('id').range(from, to)),
    fetchAll<DonneesRegularisation['lots'][number]>((from, to) => supabase
      .from('lots').select('id, tantiemes, coproprietaire_id, batiment, groupes_repartition, tantiemes_groupes')
      .eq('copropriete_id', coproId).order('id').range(from, to)),
    // select('*') : la colonne « exercice » peut ne pas encore exister.
    fetchAll<DonneesRegularisation['appels'][number]>((from, to) => supabase
      .from('appels_de_fonds').select('*').eq('copropriete_id', coproId)
      .in('statut', STATUTS_APPEL_EMIS).order('id').range(from, to)),
    fetchAll<DonneesRegularisation['depenses'][number]>((from, to) => supabase
      .from('depenses').select('id, montant, categorie, repartition_type, repartition_cible')
      .eq('copropriete_id', coproId)
      .gte('date_depense', exercice.date_debut).lte('date_depense', exercice.date_fin)
      .order('id').range(from, to)),
  ]);

  const appels = tousAppels.filter((appel) => exerciceAppel(appel) === exercice.annee);

  const [lignesAppels, repartitions] = await Promise.all([
    fetchByIds<DonneesRegularisation['lignesAppels'][number]>(appels.map((a) => a.id), (chunk, from, to) => supabase
      .from('lignes_appels_de_fonds').select('*').in('appel_de_fonds_id', chunk).order('id').range(from, to)),
    fetchByIds<DonneesRegularisation['repartitions'][number]>(depenses.map((d) => d.id), (chunk, from, to) => supabase
      .from('repartitions_depenses').select('depense_id, coproprietaire_id, montant_du')
      .in('depense_id', chunk).order('id').range(from, to)),
  ]);

  return { coproprietaires, lots, appels, lignesAppels, depenses, repartitions };
}
