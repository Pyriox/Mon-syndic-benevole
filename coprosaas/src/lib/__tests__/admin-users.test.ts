import { describe, expect, it } from 'vitest';

import { excludeAdminsFromKpis, lastVisitAt, matchesStatus, splitLinkedCopros, summarizeAccountBilling, type AccountRow } from '../admin-users';

describe('lastVisitAt', () => {
  it('ne prend ni l’inscription ni une valeur inventée quand le compte n’est jamais venu', () => {
    expect(lastVisitAt('2026-12-20', '2026-12-01')).toBe('2026-12-20');
    expect(lastVisitAt(null, '2026-12-01')).toBe('2026-12-01');
    expect(lastVisitAt(null, null)).toBeNull();
  });
});

describe('excludeAdminsFromKpis', () => {
  it('retire les admins de chaque compteur selon leur rôle, leur vérification et leur ancienneté', () => {
    const kpis = {
      total: 10, syndics: 7, members: 3, syndics_verified: 6, members_verified: 2, unconfirmed: 2,
      unconfirmed_old: 1, new_7d: 2, new_30d: 4, inactive_30d: 5, ticket_users: 1,
    };
    const result = excludeAdminsFromKpis(kpis, [
      { meta_role: null, email_confirmed_at: '2026-01-01', created_at: '2026-01-01T00:00:00Z' },
      { meta_role: 'copropriétaire', email_confirmed_at: null, created_at: '2026-12-27T00:00:00Z' },
    ], new Date('2026-12-29T00:00:00Z'));

    expect(result).toEqual({
      ...kpis, total: 8, syndics: 6, members: 2, syndics_verified: 5, members_verified: 2,
      unconfirmed: 1, new_7d: 1, new_30d: 3,
    });
  });
});

describe('matchesStatus', () => {
  const now = new Date('2026-12-29T00:00:00Z');
  const account = (extra: Partial<AccountRow> = {}): AccountRow => ({
    id: 'u', email: 'u@example.fr', full_name: '', meta_role: null, is_admin: false, email_confirmed_at: null,
    created_at: '2026-01-01T00:00:00Z', last_sign_in_at: null, last_active_at: '2026-12-28T00:00:00Z',
    suspended: false, tickets: 0, managed: [], memberOnly: [], pendingDeletion: null, ...extra,
  });
  const copro = (plan: string) => ({ id: 'c', nom: 'c', plan, plan_id: null });

  it('filtre comme les badges, sans compter les admins comme inactifs ou sans copropriété', () => {
    expect(matchesStatus(account({ managed: [copro('passe_du')] }), 'unpaid', now)).toBe(true);
    // L'impayé d'une copropriété où l'on n'est que copropriétaire ne concerne pas le compte.
    expect(matchesStatus(account({ memberOnly: [copro('passe_du')] }), 'unpaid', now)).toBe(false);
    expect(matchesStatus(account({ last_active_at: null }), 'inactive', now)).toBe(true);
    expect(matchesStatus(account(), 'inactive', now)).toBe(false);
    expect(matchesStatus(account(), 'no_copro', now)).toBe(true);
    expect(matchesStatus(account({ memberOnly: [copro('actif')] }), 'no_copro', now)).toBe(false);
    expect(matchesStatus(account({ is_admin: true, last_active_at: null }), 'inactive', now)).toBe(false);
    expect(matchesStatus(account({ pendingDeletion: '2027-01-10' }), 'deletion', now)).toBe(true);
  });
});

describe('summarizeAccountBilling', () => {
  it('réunit les clients Stripe des copropriétés et du compte, sans ceux des autres', () => {
    const invoice = (customerId: string, amount: number, created: number) => ({ customerId, amount_paid: amount, created });
    const sub = (customerId: string, userId: string | null, status: string) => ({ customerId, userId, status, monthlyAmount: 30 });
    const summary = summarizeAccountBilling({
      subscriptions: [sub('cus-copro', null, 'active'), sub('cus-compte', 'u', 'past_due'), sub('cus-autre', 'x', 'active'), sub('cus-compte', 'u', 'canceled')],
      invoices: [invoice('cus-copro', 360, 100), invoice('cus-compte', 0, 300), invoice('cus-autre', 999, 400)],
      unpaid: [{ id: 'in-1', customerId: 'cus-compte', amountDue: 45, created: 1, url: null }],
    }, 'u', ['cus-copro', null]);

    expect(summary).toMatchObject({ customerIds: ['cus-copro', 'cus-compte'], mrr: 60, paidTotal: 360, lastPaidAt: 100 });
    expect(summary.unpaid).toHaveLength(1);
  });
});

describe('splitLinkedCopros', () => {
  it('garde les deux rôles sans répéter la copropriété que le syndic habite', () => {
    const copro = (id: string) => ({ id });

    expect(splitLinkedCopros([copro('a')], [copro('a'), copro('b'), copro('b')]))
      .toEqual({ managed: [copro('a')], memberOnly: [copro('b')] });
  });
});
