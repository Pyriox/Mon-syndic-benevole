import { describe, expect, it } from 'vitest';
import { findCoproSubscription, findPlanMismatches } from '../admin-subscriptions';

const NOW = new Date('2027-01-15T12:00:00Z');

const copro = (id: string, plan: string, overrides: Partial<{ plan_period_end: string }> = {}) => ({
  id, plan, plan_period_end: null, stripe_customer_id: `cus-${id}`, stripe_subscription_id: null, ...overrides,
});
const sub = (id: string, coproId: string, status: string, created = 1) => ({ id, coproId, status, created, customerId: `cus-${coproId}` });

describe('rapprochement base / Stripe', () => {
  it('retient l’abonnement en cours le plus récent, pas un abonnement résilié', () => {
    const found = findCoproSubscription(copro('a', 'actif'), [
      sub('ancien', 'a', 'active', 1), sub('courant', 'a', 'active', 2), sub('resilie', 'a', 'canceled', 3),
    ]);

    expect(found?.id).toBe('courant');
  });

  it('signale les plans qui contredisent Stripe, et eux seuls', () => {
    const mismatches = findPlanMismatches([
      copro('conforme', 'actif'),
      copro('paye-sans-acces', 'inactif'),
      copro('acces-sans-abonnement', 'actif'),
      copro('annule-deja-regle', 'actif', { plan_period_end: '2027-06-01T00:00:00Z' }),
      copro('jamais-abonne', 'inactif'),
    ], [sub('s1', 'conforme', 'active'), sub('s2', 'paye-sans-acces', 'active')], NOW);

    expect(mismatches.map(({ copro: row, expected }) => [row.id, expected])).toEqual([
      ['paye-sans-acces', 'actif'],
      ['acces-sans-abonnement', null],
    ]);
  });
});
