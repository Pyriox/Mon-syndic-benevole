import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const mocks = vi.hoisted(() => ({ admin: vi.fn(), charges: vi.fn() }));

vi.mock('@/lib/admin-request', () => ({ getRequestAdmin: mocks.admin }));
vi.mock('@/lib/admin-query', () => ({
  selectAll: async () => ({ data: [{ nom: 'Les Tilleuls', stripe_customer_id: 'cus_1' }], error: null }),
}));
vi.mock('@/lib/stripe', () => ({ stripe: { charges: { list: () => ({ autoPagingToArray: mocks.charges }) } } }));
vi.mock('@/lib/user-event-log', () => ({ logAdminAction: vi.fn() }));

beforeEach(() => {
  mocks.admin.mockResolvedValue({ user: { email: 'admin@example.fr' }, admin: {} });
  mocks.charges.mockResolvedValue([{
    id: 'ch_1', created: 1_800_000_000, customer: 'cus_1', status: 'succeeded',
    amount: 36000, amount_refunded: 36000, disputed: false, billing_details: { email: 's@example.fr' }, description: null,
  }]);
});

describe('GET /api/admin/export/paiements', () => {
  it('exporte en euros, avec la copropriété et les remboursements', async () => {
    const csv = await (await GET()).text();

    expect(csv).toContain('ch_1;Les Tilleuls;s@example.fr;360;360;Remboursé');
  });

  it('refuse un visiteur non admin et n’exporte rien si Stripe échoue', async () => {
    mocks.admin.mockResolvedValueOnce(null);
    expect((await GET()).status).toBe(403);

    mocks.charges.mockRejectedValueOnce(new Error('réseau'));
    expect((await GET()).status).toBe(500);
  });
});
