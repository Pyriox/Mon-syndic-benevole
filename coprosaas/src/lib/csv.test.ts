import { describe, expect, it, vi } from 'vitest';
import { collectExportRows, toCsv } from './csv';

describe('toCsv', () => {
  it('échappe séparateurs et guillemets, et écrit les nombres à la française', () => {
    expect(toCsv(['a', 'b', 'c', 'd'], [['x;y', 'dit "ok"', 12.5, null]]))
      .toBe('a;b;c;d\r\n"x;y";"dit ""ok""";12,5;');
  });

  it('neutralise les formules saisies par un utilisateur, sans toucher aux nombres négatifs', () => {
    expect(toCsv(['v'], [['=HYPERLINK("x")'], ['+33'], ['@a'], [-5]]).split('\r\n').slice(1))
      .toEqual(['"\'=HYPERLINK(""x"")"', "'+33", "'@a", '-5']);
  });
});

describe('collectExportRows', () => {
  const source = (total: number) => vi.fn(async (limit: number, offset: number) => ({
    rows: Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => offset + i),
    error: null,
  }));

  it('lit toutes les pages puis signale la troncature au-delà du plafond', async () => {
    expect(await collectExportRows(2, source(5))).toMatchObject({ rows: [0, 1, 2, 3, 4], truncated: false });
    expect(await collectExportRows(2, source(5), 3)).toMatchObject({ rows: [0, 1, 2], truncated: true });
    expect(await collectExportRows(2, source(4), 4)).toMatchObject({ truncated: false });
  });

  it('remonte une erreur au lieu de produire un fichier partiel', async () => {
    const result = await collectExportRows(2, async () => ({ rows: null, error: 'boom' }));
    expect(result.error).toBe('boom');
  });
});
