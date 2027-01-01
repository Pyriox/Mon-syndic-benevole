import { beforeEach, describe, expect, it, vi } from 'vitest';

const revalidatePathMock = vi.fn();
const invalidateCoproprietairesCacheMock = vi.fn();
const rpc = vi.fn();
const upsert = vi.fn();

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
let failingTable: string | null = null;

const query = (table: string) => {
  let rows = tables[table] ?? [];
  const result = () => (table === failingTable
    ? { data: null, error: { message: 'boom' } }
    : { data: rows, error: null });
  const filter = (keep: (row: Row) => boolean) => {
    rows = rows.filter(keep);
    return builder;
  };
  const builder = {
    select: () => builder,
    order: () => builder,
    eq: (column: string, value: unknown) => filter((row) => !(column in row) || row[column] === value),
    in: (column: string, values: unknown[]) => filter((row) => !(column in row) || values.includes(row[column])),
    gte: (column: string, value: string) => filter((row) => String(row[column]) >= value),
    lte: (column: string, value: string) => filter((row) => String(row[column]) <= value),
    range: (from: number, to: number) => {
      rows = rows.slice(from, to + 1);
      return builder;
    },
    upsert,
    single: async () => ({ data: rows[0] ?? null, error: null }),
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then: (resolve: (value: ReturnType<typeof result>) => unknown) => resolve(result()),
  };
  return builder;
};

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'syndic_1' } } }) },
    from: query,
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: query, rpc }) }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: revalidatePathMock }));
vi.mock('@/lib/cached-queries', () => ({
  invalidateCoproprietairesCache: invalidateCoproprietairesCacheMock,
}));

const appel = (id: string, extra: Row = {}): Row => ({
  id, statut: 'publie', date_echeance: '2025-04-01', type_appel: 'budget_previsionnel',
  montant_total: 130, montant_fonds_travaux: 30, ...extra,
});
const ligne = (appelId: string, owner: string, extra: Row = {}): Row => ({
  appel_de_fonds_id: appelId, coproprietaire_id: owner, montant_du: 65, regularisation_ajustement: 0, part_fonds_travaux: 15, ...extra,
});
const depense = (id: string, montant: number, categorie = 'entretien'): Row => ({
  id, montant, categorie, date_depense: '2025-05-01',
});

const attendu = [
  { exercice_id: 'ex_1', coproprietaire_id: 'a', montant_appele: 50, montant_reel: 110, solde_reprise: 0, mode: 'en_attente' },
  { exercice_id: 'ex_1', coproprietaire_id: 'b', montant_appele: 50, montant_reel: 50, solde_reprise: 0, mode: 'en_attente' },
];

describe('regularisation actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    upsert.mockResolvedValue({ error: null });
    rpc.mockResolvedValue({ data: [{ copropriete_id: 'copro_1', updated_rows: 2 }], error: null });
    failingTable = null;
    tables = {
      exercices: [{ id: 'ex_1', statut: 'ouvert', copropriete_id: 'copro_1', annee: 2025, date_debut: '2025-01-01', date_fin: '2025-12-31' }],
      coproprietes: [{ id: 'copro_1', syndic_id: 'syndic_1', plan: 'actif' }],
      coproprietaires: [{ id: 'a' }, { id: 'b' }],
      lots: [
        { id: 'lot_a', tantiemes: 200, coproprietaire_id: 'a' },
        { id: 'lot_b', tantiemes: 200, coproprietaire_id: 'b' },
      ],
      appels_de_fonds: [
        appel('appel_1'),
        appel('annule', { statut: 'annulee' }),
        appel('exercice_2026', { date_echeance: '2025-12-15', exercice: 2026 }),
      ],
      lignes_appels_de_fonds: [
        // 20 € de solde antérieur reporté : pas une provision de l'exercice.
        ligne('appel_1', 'a', { montant_du: 85, regularisation_ajustement: 20 }),
        ligne('appel_1', 'b'),
        ligne('annule', 'a'),
        ligne('exercice_2026', 'a'),
      ],
      depenses: [depense('dep_1', 100), depense('dep_2', 60), depense('dep_ft', 40, 'fonds_travaux_alur')],
      repartitions_depenses: [
        { depense_id: 'dep_1', coproprietaire_id: 'a', montant_du: 80 },
        { depense_id: 'dep_1', coproprietaire_id: 'b', montant_du: 20 },
      ],
      regularisation_lignes: [],
    };
  });

  it('exclut annulés, reports, fonds de travaux et autres exercices, et répartit chaque dépense', async () => {
    const { calculerRegularisation } = await import('./actions');

    expect(await calculerRegularisation('ex_1')).toEqual({});
    expect(upsert).toHaveBeenCalledWith(attendu, { onConflict: 'exercice_id,coproprietaire_id' });
    expect(revalidatePathMock).toHaveBeenCalledWith('/regularisation');
  });

  it('n’enregistre rien quand une lecture échoue', async () => {
    failingTable = 'depenses';
    const { calculerRegularisation } = await import('./actions');

    expect((await calculerRegularisation('ex_1')).error).toMatch(/Lecture/);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('refuse sans abonnement', async () => {
    tables.coproprietes = [{ id: 'copro_1', syndic_id: 'syndic_1', plan: 'resilie' }];
    const { calculerRegularisation, cloturerExercice } = await import('./actions');

    expect((await calculerRegularisation('ex_1')).error).toMatch(/Abonnement/);
    expect((await cloturerExercice('ex_1')).error).toMatch(/Abonnement/);
    expect(upsert).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuse de clôturer un exercice non calculé, vide ou périmé', async () => {
    const { cloturerExercice } = await import('./actions');

    expect((await cloturerExercice('ex_1')).error).toMatch(/Rien à clôturer/);
    tables.regularisation_lignes = [{ coproprietaire_id: 'a', montant_appele: 0, montant_reel: 0, solde_reprise: 0 }];
    expect((await cloturerExercice('ex_1')).error).toMatch(/Rien à clôturer/);
    tables.regularisation_lignes = attendu;
    tables.depenses = [...tables.depenses, depense('tardive', 10)];
    expect((await cloturerExercice('ex_1')).error).toMatch(/Recalculer/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('utilise la RPC atomique pour clôturer un calcul à jour', async () => {
    tables.regularisation_lignes = attendu;
    const { cloturerExercice } = await import('./actions');

    expect(await cloturerExercice('ex_1')).toEqual({});
    expect(rpc).toHaveBeenCalledWith('cloturer_regularisation_exercice', { p_exercice_id: 'ex_1' });
    expect(revalidatePathMock).toHaveBeenCalledWith('/coproprietaires');
    expect(invalidateCoproprietairesCacheMock).toHaveBeenCalledWith('copro_1');
  });
});
