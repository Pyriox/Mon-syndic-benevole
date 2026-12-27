// Génération des exports CSV admin (séparateur « ; » et virgule décimale pour Excel en français).

export type CsvValue = string | number | boolean | null | undefined;

export const EXPORT_MAX_ROWS = 10_000;

function formatCell(value: CsvValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'oui' : 'non';
  if (typeof value === 'number') return String(value).replace('.', ',');

  // Un texte saisi par un utilisateur ne doit pas être interprété comme une formule par le tableur.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(headers: string[], rows: CsvValue[][]): string {
  return [headers, ...rows].map((row) => row.map(formatCell).join(';')).join('\r\n');
}

export function csvDate(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('sv-SE', { timeZone: 'Europe/Paris' }).slice(0, 16);
}

export function csvResponse(name: string, csv: string): Response {
  const day = new Date().toISOString().slice(0, 10);
  // BOM : sans lui, Excel lit les accents en ANSI.
  return new Response(`\uFEFF${csv}`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}-${day}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}

/** Parcourt une source paginée jusqu'à épuisement, avec un plafond de lignes. */
export async function collectExportRows<T>(
  pageSize: number,
  fetchPage: (limit: number, offset: number) => Promise<{ rows: T[] | null; error: string | null }>,
  maxRows = EXPORT_MAX_ROWS,
): Promise<{ rows: T[]; truncated: boolean; error: string | null }> {
  const rows: T[] = [];
  while (rows.length <= maxRows) {
    const page = await fetchPage(pageSize, rows.length);
    if (page.error || !page.rows) return { rows, truncated: false, error: page.error ?? 'Lecture impossible' };
    rows.push(...page.rows);
    if (page.rows.length < pageSize) break;
  }
  return { rows: rows.slice(0, maxRows), truncated: rows.length > maxRows, error: null };
}
