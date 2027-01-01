import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from './route';

const mocks = vi.hoisted(() => ({ live: vi.fn(), update: vi.fn(), folders: vi.fn() }));

vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [] }) }));
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => {
    const query = {
      select: () => query,
      eq: () => query,
      single: async () => ({ data: { id: 'c', syndic_id: 'ancien', stripe_customer_id: 'cus', stripe_subscription_id: 'sub' } }),
    };
    return {
      from: () => query,
      auth: {
        getUser: async () => ({ data: { user: { id: 'ancien', email: 'a@example.fr' } } }),
        signInWithPassword: async () => ({ error: null }),
      },
    };
  },
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => {
    const query = {
      update: (values: unknown) => { mocks.update(values); return query; },
      eq: () => query,
      select: async () => ({ data: [{ id: 'c' }], error: null }),
    };
    return {
      from: () => query,
      rpc: async () => ({ data: 'nouveau' }),
      auth: { admin: { getUserById: async () => ({ data: { user: { id: 'nouveau' } } }) } },
    };
  },
}));
vi.mock('@/lib/rate-limit', () => ({ rateLimit: async () => true }));
vi.mock('@/lib/stripe-subscriptions', () => ({ listLiveSubscriptions: mocks.live }));
vi.mock('@/lib/stripe-addon-management', () => ({ syncCoproAddonsFromSnapshot: async () => undefined }));
vi.mock('@/lib/transfer-document-folders', () => ({ moveDocumentFolders: mocks.folders }));
vi.mock('@/lib/cached-queries', () => ({ invalidateLayoutCache: () => undefined }));

const call = () => POST(
  new NextRequest('http://localhost/api/coproprietes/c/transferer-syndic', {
    method: 'POST', body: JSON.stringify({ email: 'n@example.fr', password: 'x' }),
  }),
  { params: Promise.resolve({ id: 'c' }) },
);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.folders.mockResolvedValue(async () => undefined);
});

describe('POST /api/coproprietes/[id]/transferer-syndic', () => {
  it('refuse tant qu’un abonnement est en cours, ou si Stripe ne répond pas', async () => {
    mocks.live.mockResolvedValueOnce([{ status: 'past_due' }]);
    expect((await call()).status).toBe(409);
    mocks.live.mockRejectedValueOnce(new Error('réseau'));
    expect((await call()).status).toBe(503);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('détache le client Stripe de l’ancien syndic', async () => {
    mocks.live.mockResolvedValueOnce([]);
    expect((await call()).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      syndic_id: 'nouveau', stripe_customer_id: null, stripe_subscription_id: null,
    }));
  });
});
