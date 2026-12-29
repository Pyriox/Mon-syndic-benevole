import type { SupabaseClient } from '@supabase/supabase-js';

/** Vrai s'il existe des données antérieures à l'année affichée, donc qu'une liste vide n'est pas un historique vide. */
export async function hasRowsBefore(
  client: SupabaseClient,
  table: 'depenses' | 'assemblees_generales' | 'appels_de_fonds',
  dateColumn: 'date_depense' | 'date_ag' | 'date_echeance',
  coproId: string,
  annee: number,
): Promise<boolean> {
  const { count } = await client
    .from(table)
    .select('id', { count: 'exact', head: true })
    .eq('copropriete_id', coproId)
    .lt(dateColumn, `${annee}-01-01`);
  return (count ?? 0) > 0;
}
