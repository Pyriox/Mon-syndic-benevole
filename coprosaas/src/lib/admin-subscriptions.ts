// Rapprochement des copropriétés (base) et de leurs abonnements (Stripe).
import { mapStripeSubscriptionStatus } from '@/lib/stripe';

export type SubscriptionCopro = {
  id: string;
  plan: string | null;
  plan_period_end: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
};

type StripeSubscription = {
  id: string;
  status: string;
  customerId: string | null;
  coproId: string | null;
  created: number;
};

// Statuts qui portent encore quelque chose : accès, essai ou somme due.
const LIVE_STATUSES = ['active', 'trialing', 'past_due', 'unpaid'];
/** Plans qui n'ont de sens qu'avec un abonnement Stripe en cours. */
const SUBSCRIBED_PLANS = ['actif', 'essai', 'passe_du'];

/** Abonnement en cours d'une copropriété ; le plus récent s'il y en a plusieurs. */
export function findCoproSubscription<T extends StripeSubscription>(copro: SubscriptionCopro, subscriptions: T[]): T | null {
  return subscriptions
    .filter((sub) => LIVE_STATUSES.includes(sub.status) && (
      sub.coproId === copro.id
      || sub.id === copro.stripe_subscription_id
      || (copro.stripe_customer_id !== null && sub.customerId === copro.stripe_customer_id)
    ))
    .sort((a, b) => b.created - a.created)[0] ?? null;
}

/** Copropriétés dont le plan en base contredit Stripe. `expected` : null s'il ne devrait pas y avoir d'abonnement. */
export function findPlanMismatches<C extends SubscriptionCopro, S extends StripeSubscription>(
  copros: C[],
  subscriptions: S[],
  now: Date,
): Array<{ copro: C; expected: string | null }> {
  return copros.flatMap((copro): Array<{ copro: C; expected: string | null }> => {
    const sub = findCoproSubscription(copro, subscriptions);
    if (sub) {
      const expected = mapStripeSubscriptionStatus(sub.status);
      return expected === copro.plan ? [] : [{ copro, expected }];
    }
    if (!SUBSCRIBED_PLANS.includes(copro.plan ?? '')) return [];
    // Abonnement annulé mais déjà réglé : l'accès court jusqu'à la fin de la période.
    const paidAccess = copro.plan === 'actif' && !!copro.plan_period_end && Date.parse(copro.plan_period_end) > now.getTime();
    return paidAccess ? [] : [{ copro, expected: null }];
  });
}
