import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { DELETE } from './route';

const mocks = vi.hoisted(() => ({
  signIn: vi.fn(),
  copro: vi.fn(),
  deleteData: vi.fn(),
  listSubscriptions: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: 'u', email: 'syndic@example.fr' } } }),
      signInWithPassword: mocks.signIn,
    },
  }),
}));
vi.mock('@/lib/supabase/admin', () => {
  const query = { select: () => query, eq: () => query, maybeSingle: () => mocks.copro() };
  return { createAdminClient: () => ({ from: () => query }) };
});
vi.mock('@/lib/delete-copropriete-data', () => ({ deleteCoproprieteData: mocks.deleteData }));
vi.mock('@/lib/rate-limit', () => ({ rateLimit: async () => true }));
vi.mock('@/lib/stripe', () => ({ getStripe: () => ({ subscriptions: { list: mocks.listSubscriptions } }) }));

const call = () => DELETE(
  new NextRequest('http://localhost/api/coproprietes/c', { method: 'DELETE', body: JSON.stringify({ password: 'x' }) }),
  { params: Promise.resolve({ id: 'c' }) },
);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.signIn.mockResolvedValue({ error: null });
  mocks.copro.mockResolvedValue({ data: { id: 'c' } });
  mocks.deleteData.mockResolvedValue({ ok: true });
});

describe('DELETE /api/coproprietes/[id]', () => {
  it('ne supprime rien si le mot de passe est faux ou si le compte n’est pas le syndic', async () => {
    mocks.signIn.mockResolvedValueOnce({ error: { message: 'invalid' } });
    expect((await call()).status).toBe(401);

    mocks.copro.mockResolvedValueOnce({ data: null });
    expect((await call()).status).toBe(404);

    expect(mocks.deleteData).not.toHaveBeenCalled();
  });

  it('supprime la copropriété du syndic avec ses fichiers', async () => {
    expect((await call()).status).toBe(200);
    expect(mocks.deleteData).toHaveBeenCalledWith(expect.anything(), 'c');
  });

  it('refuse tant qu’un abonnement peut facturer, ou si Stripe ne répond pas', async () => {
    mocks.copro.mockResolvedValue({ data: { id: 'c', stripe_customer_id: 'cus_1', stripe_subscription_id: null } });

    mocks.listSubscriptions.mockResolvedValueOnce({ data: [{ status: 'trialing', cancel_at_period_end: false }] });
    expect((await call()).status).toBe(409);

    mocks.listSubscriptions.mockRejectedValueOnce(new Error('réseau'));
    expect((await call()).status).toBe(503);
    expect(mocks.deleteData).not.toHaveBeenCalled();

    mocks.listSubscriptions.mockResolvedValueOnce({
      data: [{ status: 'active', cancel_at_period_end: true }, { status: 'canceled', cancel_at_period_end: false }],
    });
    expect((await call()).status).toBe(200);
  });
});
