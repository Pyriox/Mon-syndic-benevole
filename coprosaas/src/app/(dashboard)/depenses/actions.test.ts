import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ redirect: vi.fn() }));

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
const rpc = vi.fn<(name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>>();
const writes: string[] = [];

const query = (table: string) => {
  let rows = tables[table] ?? [];
  let error: { message: string } | null = null;
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      rows = rows.filter((row) => row[column] === value);
      return builder;
    },
    in: (column: string, values: unknown[]) => {
      rows = rows.filter((row) => values.includes(row[column]));
      return builder;
    },
    limit: () => builder,
    insert: () => {
      writes.push(`insert:${table}`);
      rows = [{ id: 'dep-new' }];
      if (table === 'repartitions_depenses') error = { message: 'boom' };
      return builder;
    },
    delete: () => {
      writes.push(`delete:${table}`);
      return builder;
    },
    maybeSingle: async () => ({ data: rows[0] ?? null, error }),
    single: async () => ({ data: rows[0] ?? null, error }),
    then: (resolve: (value: { data: Row[]; error: typeof error }) => unknown) => resolve({ data: rows, error }),
  };
  return builder;
};

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'syndic-1' } } }) },
    from: query,
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: query, rpc }) }));

const saisie = {
  coproprieteId: 'copro-1',
  titre: 'Assurance',
  categorie: 'assurance',
  montant: 100,
  date_depense: '2026-03-01',
  description: null,
  repartition_type: 'generale' as const,
  repartition_cible: null,
};

describe('actions des dépenses', () => {
  beforeEach(() => {
    writes.length = 0;
    rpc.mockReset();
    rpc.mockResolvedValue({ data: 'dep-1', error: null });
    tables = {
      coproprietes: [{ id: 'copro-1', syndic_id: 'syndic-1', plan: 'actif' }],
      depenses: [{ id: 'dep-1', copropriete_id: 'copro-1', montant: 100, date_depense: '2026-02-01', categorie: 'assurance', repartition_type: 'generale', repartition_cible: null }],
      repartitions_depenses: [{ depense_id: 'dep-1', coproprietaire_id: 'ancien', montant_du: 100 }],
      lots: [{ id: 'lot-1', copropriete_id: 'copro-1', coproprietaire_id: 'nouveau', tantiemes: 100 }],
      exercices: [],
    };
  });

  it('conserve la répartition d’origine quand le montant et la clé ne changent pas', async () => {
    const { enregistrerDepense } = await import('./actions');

    await enregistrerDepense({ ...saisie, depenseId: 'dep-1', titre: 'Assurance 2026' });
    await enregistrerDepense({ ...saisie, depenseId: 'dep-1', montant: 120 });

    expect(rpc.mock.calls[0][1].p_repartition).toBeNull();
    expect(rpc.mock.calls[1][1].p_repartition).toEqual([{ lot_id: 'lot-1', coproprietaire_id: 'nouveau', montant_du: 120 }]);
  });

  it('refuse une dépense datée d’un exercice clôturé', async () => {
    tables.exercices = [{ id: 'ex', copropriete_id: 'copro-1', statut: 'cloture', annee: 2026 }];
    const { enregistrerDepense, supprimerDepense } = await import('./actions');

    expect((await enregistrerDepense(saisie)).error).toMatch(/clôturé/);
    expect((await supprimerDepense('dep-1')).error).toMatch(/clôturé/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('sans la migration, annule la dépense si la répartition échoue', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'not found' } });
    const { enregistrerDepense } = await import('./actions');

    expect((await enregistrerDepense(saisie)).error).toBeDefined();
    expect(writes).toEqual(['insert:depenses', 'insert:repartitions_depenses', 'delete:depenses']);
  });
});
