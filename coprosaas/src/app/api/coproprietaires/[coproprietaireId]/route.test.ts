import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { DELETE } from './route';

const ID = '11111111-1111-4111-8111-111111111111';

const mocks = vi.hoisted(() => ({ fiche: vi.fn(), rpc: vi.fn(), count: vi.fn() }));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'syndic' } } }) } }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    rpc: mocks.rpc,
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        neq: () => query,
        maybeSingle: async () => ({ data: mocks.fiche(), error: null }),
        then: (resolve: (value: unknown) => unknown) => resolve({ count: mocks.count(table), error: null }),
      };
      return query;
    },
  }),
}));
vi.mock('@/lib/actions/revalidate-copro-finance', () => ({ revalidateCoproFinance: async () => undefined }));
vi.mock('@/lib/invitations-server', () => ({ revokeOrphanInvitations: async () => undefined }));

const call = () => DELETE(new NextRequest(`http://localhost/api/coproprietaires/${ID}`, { method: 'DELETE' }), {
  params: Promise.resolve({ coproprietaireId: ID }),
});
const fiche = (solde: number, syndic = 'syndic') => ({ id: ID, copropriete_id: 'c', email: null, solde, coproprietes: { syndic_id: syndic } });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.fiche.mockReturnValue(fiche(0));
  mocks.count.mockReturnValue(0);
  mocks.rpc.mockResolvedValue({ error: null });
});

describe('DELETE /api/coproprietaires/[id]', () => {
  it('refuse une autre copropriété, un solde non nul, des documents ou des appels', async () => {
    mocks.fiche.mockReturnValueOnce(fiche(0, 'autre'));
    expect((await call()).status).toBe(404);

    mocks.fiche.mockReturnValueOnce(fiche(-12));
    const refused = await call();
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toMatch(/Avoir 12,00/);

    mocks.count.mockImplementation((table: string) => (table === 'lignes_appels_de_fonds' ? 1 : 0));
    expect((await call()).status).toBe(409);
    expect(mocks.rpc).not.toHaveBeenCalled();

    // Sans la migration, les documents personnels bloquent aussi
    mocks.count.mockImplementation((table: string) => (table === 'documents' ? 1 : 0));
    mocks.rpc.mockResolvedValueOnce({ error: { code: 'PGRST202' } });
    expect((await call()).status).toBe(409);
  });

  it('n’annonce pas de succès si la suppression échoue', async () => {
    mocks.rpc.mockResolvedValueOnce({ error: { code: '23503', message: 'fk' } });
    expect((await call()).status).toBe(409);
    expect((await call()).status).toBe(200);
  });
});
