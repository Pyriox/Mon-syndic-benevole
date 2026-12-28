import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getRequestAdmin: vi.fn(),
  retrieve: vi.fn(),
  list: vi.fn(),
  syncAddons: vi.fn(),
}));
vi.mock('@/lib/admin-request', () => ({ getRequestAdmin: mocks.getRequestAdmin }));
vi.mock('@/lib/user-event-log', () => ({ logAdminAction: vi.fn() }));
vi.mock('@/lib/stripe-addon-management', () => ({ syncCoproAddonsFromSnapshot: mocks.syncAddons }));
vi.mock('@/lib/stripe', () => ({
  getStripe: () => ({ subscriptions: { retrieve: mocks.retrieve, list: mocks.list } }),
  extractStripeSubscriptionSnapshot: () => ({ planId: 'confort', currentPeriodEnd: null, cancelAtPeriodEnd: false }),
  mapStripeSubscriptionStatus: () => 'actif',
}));

import { POST } from './route';

const COPRO = '123e4567-e89b-12d3-a456-426614174000';

function request() {
  return new Request('http://localhost/api/admin/stripe/sync-copro', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ coproId: COPRO }),
  }) as NextRequest;
}

describe('POST /api/admin/stripe/sync-copro', () => {
  const update = vi.fn();

  function givenCopro(copro: { stripe_subscription_id: string | null; stripe_customer_id: string | null }) {
    mocks.getRequestAdmin.mockResolvedValue({
      user: { id: 'admin', email: 'admin@example.fr' },
      admin: {
        from: () => ({
          select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: COPRO, nom: 'Les Lilas', plan: 'actif', ...copro }, error: null }) }) }),
          update,
        }),
      },
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    update.mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) });
    mocks.retrieve.mockResolvedValue({ status: 'active' });
  });

  it('désactive la copropriété quand Stripe répond resource_missing', async () => {
    givenCopro({ stripe_subscription_id: 'sub_disparu', stripe_customer_id: 'cus_1' });
    mocks.retrieve.mockRejectedValue(Object.assign(new Error('introuvable'), { code: 'resource_missing' }));
    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ plan: 'inactif', stripe_subscription_id: null }));
  });

  it('ne touche à rien sur une autre erreur Stripe', async () => {
    givenCopro({ stripe_subscription_id: 'sub_1', stripe_customer_id: 'cus_1' });
    mocks.retrieve.mockRejectedValue(Object.assign(new Error('panne'), { code: 'api_error' }));
    const response = await POST(request());

    expect(response.status).toBe(502);
    expect(update).not.toHaveBeenCalled();
  });

  it('ne rattache jamais un abonnement résilié ou expiré', async () => {
    givenCopro({ stripe_subscription_id: null, stripe_customer_id: 'cus_1' });
    mocks.list.mockResolvedValue({ data: [{ id: 'sub_a', status: 'canceled' }, { id: 'sub_b', status: 'incomplete_expired' }] });
    const response = await POST(request());

    expect(response.status).toBe(404);
    expect(update).not.toHaveBeenCalled();
  });

  it('préfère l’abonnement actif à un abonnement résilié plus récent', async () => {
    givenCopro({ stripe_subscription_id: null, stripe_customer_id: 'cus_1' });
    mocks.list.mockResolvedValue({ data: [{ id: 'sub_recent', status: 'canceled' }, { id: 'sub_actif', status: 'active' }] });
    await POST(request());

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ stripe_subscription_id: 'sub_actif' }));
  });
});
