import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));

type RpcArgs = Record<string, unknown>;
const rpc = vi.fn<(name: string, args: RpcArgs) => Promise<{ data: string[]; error: null }>>(async () => ({ data: ['a', 'b'], error: null }));
let plan = 'actif';

const query = (data: unknown) => {
  const builder = {
    select: () => builder,
    eq: () => builder,
    maybeSingle: async () => ({ data, error: null }),
    then: (resolve: (value: { data: unknown; error: null }) => unknown) => resolve({ data, error: null }),
  };
  return builder;
};

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'syndic-1' } } }) },
    from: () => query({ id: 'copro-1', syndic_id: 'syndic-1', plan }),
  }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    rpc,
    from: () => query([{ id: 'lot-1', coproprietaire_id: 'cp-1', tantiemes: 100 }]),
  }),
}));

const body = {
  coproprieteId: 'copro-1',
  titre: 'Budget',
  typeAppel: 'budget_previsionnel',
  postes: [{ libelle: 'Assurance', categorie: 'autre', montant: 100 }],
  versements: [{ date: '2020-01-01', montant: 50 }, { date: '2099-01-01', montant: 50 }],
};

async function post(payload: unknown) {
  const { POST } = await import('./route');
  return POST(new NextRequest('http://localhost/api/appels-de-fonds', { method: 'POST', body: JSON.stringify(payload) }));
}

const appelsEnvoyes = () => rpc.mock.calls[0][1].p_appels as Array<{ titre: string; montant_total: number; lignes?: unknown[] }>;

describe('POST /api/appels-de-fonds', () => {
  beforeEach(() => {
    rpc.mockClear();
    plan = 'actif';
  });

  it('crée la série en une transaction, sans marquer réglé sans confirmation', async () => {
    const response = await post(body);

    expect(response.status).toBe(201);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(appelsEnvoyes().map((a) => [a.titre, a.montant_total, a.lignes])).toEqual([
      ['Budget — 1/2', 50, undefined],
      ['Budget — 2/2', 50, undefined],
    ]);
  });

  it('enregistre comme réglés les seuls versements passés sur demande explicite', async () => {
    await post({ ...body, importPastAsPaid: true });

    expect(appelsEnvoyes()[0].lignes).toEqual([
      { coproprietaire_id: 'cp-1', lot_id: 'lot-1', montant: 50, montant_fonds_travaux: 0 },
    ]);
    expect(appelsEnvoyes()[1].lignes).toBeUndefined();
  });

  it('ne transmet l’exercice que s’il diffère de l’année de l’échéance', async () => {
    await post({ ...body, exercice: 2027, versements: [{ date: '2026-12-15', montant: 50 }, { date: '2027-05-01', montant: 50 }] });

    const [premier, second] = rpc.mock.calls[0][1].p_appels as Array<{ exercice?: number }>;
    expect(premier.exercice).toBe(2027);
    expect(second).not.toHaveProperty('exercice');
    expect((await post({ ...body, exercice: 2030 })).status).toBe(400);
  });

  it('refuse sans abonnement ou avec un échéancier incohérent', async () => {
    expect((await post({ ...body, versements: [{ date: '2099-01-01', montant: 90 }] })).status).toBe(400);
    plan = 'resilie';
    expect((await post(body)).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
});
