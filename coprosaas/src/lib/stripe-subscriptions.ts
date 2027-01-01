// ============================================================
// Lecture de l'état réel des abonnements chez Stripe.
// ============================================================
import type Stripe from 'stripe';
import { stripe } from '@/lib/stripe';

const ENDED_STATUSES = ['canceled', 'incomplete_expired'];

export const isEndedSubscription = (status: string) => ENDED_STATUSES.includes(status);

export const isMissingStripeResource = (err: unknown) =>
  (err as { code?: string } | null)?.code === 'resource_missing';

/** Client créé par un autre compte (ancien syndic) : ni réutilisé, ni ouvert par le syndic actuel. */
export function isForeignCustomer(customer: unknown, userId: string): boolean {
  const owner = (customer as { metadata?: Record<string, string> | null } | null)?.metadata?.supabase_user_id;
  return Boolean(owner) && owner !== userId;
}

export const FOREIGN_CUSTOMER_ERROR =
  'La facturation de cette copropriété appartient à l’ancien syndic. Contactez le support.';

/** L'abonnement tel que Stripe le connaît aujourd'hui ; `null` s'il n'existe pas. */
export async function retrieveSubscription(id: string): Promise<Stripe.Subscription | null> {
  try {
    return await stripe.subscriptions.retrieve(id, { expand: ['items.data.price.product'] });
  } catch (err) {
    if (isMissingStripeResource(err)) return null;
    throw err;
  }
}

/** Abonnements non terminés d'une copropriété (chaque copropriété a son propre client Stripe). */
export async function listLiveSubscriptions(
  customerId: string | null | undefined,
  subscriptionId?: string | null,
): Promise<Stripe.Subscription[]> {
  const listed = customerId
    ? await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 })
      .then((page) => page.data)
      .catch((err) => { if (isMissingStripeResource(err)) return [] as Stripe.Subscription[]; throw err; })
    : [];
  if (subscriptionId && !listed.some((subscription) => subscription.id === subscriptionId)) {
    const stored = await retrieveSubscription(subscriptionId);
    if (stored) listed.push(stored);
  }
  return listed.filter((subscription) => !isEndedSubscription(subscription.status));
}

/**
 * Client Stripe déjà créé pour cette copropriété PAR CE syndic. Après un transfert,
 * le client de l'ancien syndic ne doit jamais être réutilisé.
 */
export async function findCoproCustomerId(coproId: string, userId: string): Promise<string | null> {
  const searched = await stripe.customers.search({
    query: `metadata['copropriete_id']:'${coproId.replace(/['\\]/g, '')}'`,
    limit: 20,
  });
  return searched.data.find((customer) => customer.metadata?.supabase_user_id === userId)?.id ?? null;
}
