// PostgREST plafonne chaque réponse (1000 lignes par défaut) sans erreur : toute
// agrégation faite côté Node sur un select non borné est donc silencieusement tronquée.
// selectAll pagine avec .range() jusqu'à épuisement. Le builder doit être trié de
// façon déterministe (ex. .order('id')) pour que les pages ne se chevauchent pas.
type PageResult<T> = { data: T[] | null; error: { message: string } | null };

export async function selectAll<T>(
  buildPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
  { pageSize = 1000, maxRows = 100_000 }: { pageSize?: number; maxRows?: number } = {},
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = [];
  for (let from = 0; from < maxRows; from += pageSize) {
    const { data, error } = await buildPage(from, from + pageSize - 1);
    if (error) return { data: rows, error };
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return { data: rows, error: null };
}
