import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { computeDeletionDate, deletionCutoffs, warningCutoff } from '../resilie-retention';
import { deleteCoproprieteData } from '../delete-copropriete-data';

describe('resilie-retention', () => {
  it('annonce J+90 quand l\u2019avertissement part \u00e0 J+60', () => {
    const resilieAt = new Date('2027-01-01T00:00:00Z');
    const warnedAt = new Date('2027-03-02T04:45:00Z');
    expect(computeDeletionDate(resilieAt, warnedAt).toISOString().slice(0, 10)).toBe('2027-04-01');
  });

  it('garantit 30 jours de pr\u00e9avis quand l\u2019avertissement est en retard', () => {
    const resilieAt = new Date('2027-01-01T00:00:00Z');
    const warnedAt = new Date('2027-05-01T00:00:00Z');
    expect(computeDeletionDate(resilieAt, warnedAt).toISOString().slice(0, 10)).toBe('2027-05-31');
  });

  it('calcule les seuils d\u2019avertissement et de suppression', () => {
    const now = new Date('2027-06-01T00:00:00Z');
    expect(warningCutoff(now)).toBe('2027-04-02T00:00:00.000Z');
    expect(deletionCutoffs(now)).toEqual({
      resilieBefore: '2027-03-03T00:00:00.000Z',
      warnedBefore: '2027-05-02T00:00:00.000Z',
    });
  });
});

type Call = { table: string; ops: Array<[string, unknown[]]> };

function makeAdmin(options: { failTable?: string; files?: Record<string, Array<{ name: string; id: string | null }>> } = {}) {
  const calls: Call[] = [];
  const removed: string[][] = [];

  const from = (table: string) => {
    const call: Call = { table, ops: [] };
    calls.push(call);
    const builder: unknown = new Proxy(
      {},
      {
        get(_target, prop: string) {
          if (prop === 'then') {
            return (resolve: (value: unknown) => void) =>
              resolve({
                data: call.ops.some(([op]) => op === 'select') ? [{ id: `${table}-1` }] : null,
                error: table === options.failTable ? { message: 'boom' } : null,
              });
          }
          return (...args: unknown[]) => {
            call.ops.push([prop, args]);
            return builder;
          };
        },
      },
    );
    return builder;
  };

  const storage = {
    from: () => ({
      list: async (dir: string, search?: { search?: string }) => ({
        data: (options.files?.[dir] ?? []).filter((file) => !search?.search || file.name.includes(search.search)),
        error: null,
      }),
      remove: async (paths: string[]) => {
        removed.push(paths);
        return { error: null };
      },
    }),
  };

  return { admin: { from, storage } as unknown as SupabaseClient, calls, removed };
}

describe('deleteCoproprieteData', () => {
  it('supprime les fichiers (dossiers inclus) puis les tables, copropri\u00e9t\u00e9 en dernier', async () => {
    const { admin, calls, removed } = makeAdmin({
      files: {
        'copro-1': [
          { name: 'a.pdf', id: 'obj-1' },
          { name: 'sous-dossier', id: null },
        ],
        'copro-1/sous-dossier': [{ name: 'b.pdf', id: 'obj-2' }],
        incidents: [{ name: 'incidents-1-111.jpg', id: 'obj-3' }, { name: 'autre-222.jpg', id: 'obj-4' }],
      },
    });

    const result = await deleteCoproprieteData(admin, 'copro-1');

    expect(result).toEqual({ ok: true });
    expect(removed.flat().sort()).toEqual(['copro-1/a.pdf', 'copro-1/sous-dossier/b.pdf', 'incidents/incidents-1-111.jpg']);

    const deletedTables = calls
      .filter((c) => c.ops.some(([op]) => op === 'delete'))
      .map((c) => c.table);
    expect(deletedTables.at(-1)).toBe('coproprietes');
    expect(deletedTables).toEqual(expect.arrayContaining(['depenses', 'documents', 'coproprietaires', 'lots']));
  });

  it('retourne une erreur sans supprimer la copropri\u00e9t\u00e9 si une \u00e9tape \u00e9choue', async () => {
    const { admin, calls } = makeAdmin({ failTable: 'documents' });

    const result = await deleteCoproprieteData(admin, 'copro-1');

    expect(result.ok).toBe(false);
    expect(result.error).toContain('phase2');
    expect(calls.some((c) => c.table === 'coproprietes' && c.ops.some(([op]) => op === 'delete'))).toBe(false);
  });
});
