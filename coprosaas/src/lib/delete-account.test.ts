import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const mocks = vi.hoisted(() => ({
  cancel: vi.fn(), retrieve: vi.fn(), update: vi.fn(), erase: vi.fn(), updateUser: vi.fn(), listUsers: vi.fn(),
}));
vi.mock('@/lib/stripe', () => ({
  getStripe: () => ({ subscriptions: { cancel: mocks.cancel, retrieve: mocks.retrieve, update: mocks.update } }),
}));
vi.mock('@/lib/erase-user-data', () => ({ eraseUserPersonalData: mocks.erase }));

import { deleteAccount, purgeExpiredAccounts, reactivateAccount, scheduleAccountDeletion } from './delete-account';

/** Client factice qui note chaque écriture, dans l'ordre. */
function makeAdmin(order: string[], deleteError: { message: string } | null = null) {
  const from = (table: string) => {
    let operation = 'select';
    const builder: unknown = new Proxy({}, {
      get(_target, prop: string) {
        if (prop === 'then') {
          return (resolve: (value: unknown) => void) => {
            if (operation !== 'select') order.push(`${operation} ${table}`);
            const data = table === 'profiles' ? { unsubscribe_marketing: false } : [{ stripe_subscription_id: 'sub_1' }];
            resolve({ data: operation === 'select' ? data : null, error: null });
          };
        }
        return () => {
          if (prop === 'update' || prop === 'delete') operation = prop;
          return builder;
        };
      },
    });
    return builder;
  };
  const deleteUser = async () => {
    order.push('suppression du compte');
    return { error: deleteError };
  };
  return { from, auth: { admin: { deleteUser, updateUserById: mocks.updateUser, listUsers: mocks.listUsers } } } as unknown as SupabaseClient;
}

const account = { userId: 'u1', email: 'Jean@Example.fr', reason: 'dormant_account' } as const;

describe('deleteAccount', () => {
  let order: string[];

  beforeEach(() => {
    vi.clearAllMocks();
    order = [];
    mocks.retrieve.mockResolvedValue({ status: 'active' });
    mocks.cancel.mockImplementation(async () => { order.push('résiliation Stripe'); });
    mocks.erase.mockImplementation(async () => { order.push('effacement'); return { ok: true, errors: [] }; });
  });

  it('résilie, supprime le compte, puis seulement détache et efface', async () => {
    const result = await deleteAccount(makeAdmin(order), account);

    expect(result).toEqual({ ok: true, erasureComplete: true, cancelledSubscriptions: 1 });
    expect(order.indexOf('résiliation Stripe')).toBeLessThan(order.indexOf('suppression du compte'));
    for (const step of ['update coproprietes', 'delete profiles', 'effacement']) {
      expect(order.indexOf(step)).toBeGreaterThan(order.indexOf('suppression du compte'));
    }
  });

  it('ne détache et n’efface rien quand la suppression du compte échoue', async () => {
    const result = await deleteAccount(makeAdmin(order, { message: 'contrainte' }), account);

    expect(result).toMatchObject({ ok: false, step: 'account', cancelledSubscriptions: 1 });
    expect(order).not.toContain('update coproprietes');
    expect(order).not.toContain('delete profiles');
    expect(mocks.erase).not.toHaveBeenCalled();
  });

  it('s’arrête avant tout quand Stripe refuse la résiliation', async () => {
    mocks.cancel.mockRejectedValue(new Error('panne'));
    const result = await deleteAccount(makeAdmin(order), account);

    expect(result).toMatchObject({ ok: false, step: 'stripe' });
    expect(order).toEqual([]);
  });
});

describe('suppression différée', () => {
  const now = new Date('2026-12-28T12:00:00Z');

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.retrieve.mockResolvedValue({ status: 'active', cancel_at_period_end: false });
    mocks.cancel.mockResolvedValue({});
    mocks.updateUser.mockResolvedValue({ error: null });
    mocks.erase.mockResolvedValue({ ok: true, errors: [] });
  });

  it('programme la résiliation et la suppression à 30 jours, sans rien supprimer', async () => {
    const order: string[] = [];
    const result = await scheduleAccountDeletion(makeAdmin(order), 'u1', now);

    expect(result).toMatchObject({
      ok: true,
      pending: { scheduled_for: '2027-01-27T12:00:00.000Z', paused_subscriptions: ['sub_1'], restore_marketing: true },
    });
    expect(mocks.update).toHaveBeenCalledWith('sub_1', { cancel_at_period_end: true });
    expect(mocks.cancel).not.toHaveBeenCalled();
    expect(order).toEqual(['update profiles']);
  });

  it('ne s’approprie pas une résiliation déjà demandée par l’utilisateur', async () => {
    mocks.retrieve.mockResolvedValue({ status: 'active', cancel_at_period_end: true });
    const result = await scheduleAccountDeletion(makeAdmin([]), 'u1', now);

    expect(result).toMatchObject({ ok: true, pending: { paused_subscriptions: [] } });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('à la réactivation, reprend l’abonnement et retire la suppression programmée', async () => {
    mocks.retrieve.mockResolvedValue({ status: 'active', cancel_at_period_end: true });
    const pending = { requested_at: '', scheduled_for: now.toISOString(), paused_subscriptions: ['sub_1'], restore_marketing: false };
    const result = await reactivateAccount(makeAdmin([]), 'u1', pending);

    expect(result).toEqual({ ok: true });
    expect(mocks.update).toHaveBeenCalledWith('sub_1', { cancel_at_period_end: false });
    expect(mocks.updateUser).toHaveBeenCalledWith('u1', { app_metadata: { pending_deletion: null } });
  });

  it('ne supprime que les comptes dont le délai est écoulé', async () => {
    const user = (id: string, scheduledFor?: string) => ({
      id, email: `${id}@example.fr`, app_metadata: scheduledFor ? { pending_deletion: { scheduled_for: scheduledFor } } : {},
    });
    mocks.listUsers.mockResolvedValue({
      data: { users: [user('echu', '2026-12-27T00:00:00Z'), user('en-attente', '2027-01-20T00:00:00Z'), user('normal')] },
      error: null,
    });
    const result = await purgeExpiredAccounts(makeAdmin([]), now);

    expect(result).toEqual({ deleted: 1, failed: [] });
    expect(mocks.erase).toHaveBeenCalledTimes(1);
    expect(mocks.erase).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: 'echu' }));
  });
});
