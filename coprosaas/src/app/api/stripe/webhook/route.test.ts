import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  insert: vi.fn(),
  eventRow: vi.fn(),
  copro: vi.fn(),
  coproUpdate: vi.fn(),
  retrieve: vi.fn(),
  event: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      let values: unknown = null;
      const result = () => {
        if (table === 'coproprietes' && values) return { data: null, ...mocks.coproUpdate(values) };
        if (table === 'coproprietes') return { data: mocks.copro(), error: null };
        if (values) return { data: [{ stripe_event_id: 'evt' }], error: null };
        return { data: mocks.eventRow(), error: null };
      };
      const query = {
        insert: async () => mocks.insert(),
        select: () => query,
        update: (next: unknown) => { values = next; return query; },
        eq: () => query,
        maybeSingle: async () => result(),
        then: (resolve: (value: unknown) => unknown) => resolve(result()),
      };
      return query;
    },
  }),
}));
vi.mock('@/lib/stripe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/stripe')>()),
  stripe: { webhooks: { constructEvent: () => mocks.event() }, subscriptions: { retrieve: mocks.retrieve } },
}));
vi.mock('@/lib/stripe-addon-management', () => ({ syncCoproAddonsFromSnapshot: vi.fn() }));
vi.mock('@/lib/admin-stripe-cache', () => ({ invalidateAdminStripeCache: vi.fn() }));
vi.mock('@/lib/email-delivery', () => ({ trackResendSendResult: vi.fn() }));
vi.mock('resend', () => ({ Resend: class { emails = { send: vi.fn() }; } }));

const call = () => POST(new NextRequest('http://localhost/api/stripe/webhook', {
  method: 'POST', body: '{}', headers: { 'stripe-signature': 's' },
}));

const subscription = (id: string, status: string) => ({ id, status, customer: 'cus', created: 1, metadata: {}, items: { data: [] } });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec';
  mocks.insert.mockReturnValue({ error: null });
  mocks.coproUpdate.mockReturnValue({ error: null });
  mocks.copro.mockReturnValue({ id: 'c', stripe_subscription_id: 'sub_new', stripe_customer_id: 'cus' });
  mocks.event.mockReturnValue({
    id: 'evt', type: 'customer.subscription.updated',
    data: { object: { id: 'sub_new', status: 'active', customer: 'cus', metadata: { copropriete_id: 'c' } } },
  });
  mocks.retrieve.mockResolvedValue(subscription('sub_new', 'past_due'));
});

describe('POST /api/stripe/webhook', () => {
  it('rejoue un événement en échec, pas un événement traité ou en cours', async () => {
    mocks.insert.mockReturnValue({ error: { code: '23505' } });
    const row = (status: string) => ({ status, received_at: new Date().toISOString() });

    mocks.eventRow.mockReturnValueOnce(row('processed'));
    expect((await call()).status).toBe(200);
    mocks.eventRow.mockReturnValueOnce(row('processing'));
    expect((await call()).status).toBe(409);
    expect(mocks.coproUpdate).not.toHaveBeenCalled();

    mocks.eventRow.mockReturnValueOnce(row('failed'));
    expect((await call()).status).toBe(200);
    expect(mocks.coproUpdate).toHaveBeenCalled();
  });

  it('applique l’état actuel chez Stripe et répond 500 si l’écriture échoue', async () => {
    expect((await call()).status).toBe(200);
    expect(mocks.coproUpdate).toHaveBeenCalledWith(expect.objectContaining({ plan: 'passe_du' }));

    mocks.coproUpdate.mockReturnValueOnce({ error: { message: 'panne' } });
    expect((await call()).status).toBe(500);
  });

  it('ignore la fin d’un abonnement qui n’est plus celui de la copropriété', async () => {
    mocks.event.mockReturnValue({
      id: 'evt', type: 'customer.subscription.deleted',
      data: { object: { id: 'sub_old', customer: 'cus', metadata: { copropriete_id: 'c' } } },
    });
    mocks.retrieve.mockResolvedValue(subscription('sub_old', 'canceled'));

    expect((await call()).status).toBe(200);
    expect(mocks.coproUpdate).not.toHaveBeenCalled();
  });
});
