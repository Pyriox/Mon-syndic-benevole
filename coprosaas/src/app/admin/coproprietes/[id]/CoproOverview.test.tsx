// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CoproOverview from './CoproOverview';

const sub = (customerId: string, monthlyAmount: number) => ({ customerId, userId: 'u', status: 'active', monthlyAmount });

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/lib/admin-stripe-cache', () => ({
  loadDashboardStripe: async () => ({ subscriptions: [sub('cus_ici', 12), sub('cus_ailleurs', 30)], invoices: [], unpaid: [] }),
}));

afterEach(cleanup);

function fakeAdmin() {
  const query: Record<string, unknown> = {
    then: (resolve: (value: unknown) => void) => resolve({ data: [], count: 0, error: null }),
  };
  for (const method of ['select', 'eq', 'neq', 'order', 'limit', 'range']) query[method] = () => query;
  query.maybeSingle = async () => ({ data: null, error: null });
  return {
    from: () => query,
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 'syndic@example.fr', last_sign_in_at: null } } }) } },
  } as never;
}

describe('fiche admin d’une copropriété', () => {
  it('ne facture à la copropriété que son propre client Stripe', async () => {
    render(await CoproOverview({
      admin: fakeAdmin(), coproId: 'c', coproNom: 'Les Tilleuls', syndicId: 'u', declaredLots: 4, stripeCustomerId: 'cus_ici', hasSubscription: true,
    }));

    expect(screen.getByText('MRR').nextElementSibling?.textContent).toMatch(/^12/);
    expect(screen.getByText('Lots importés').nextElementSibling?.textContent).toBe('0 sur 4 déclarés');
  });
});
