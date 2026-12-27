import 'server-only';

import { revalidateTag, unstable_cache } from 'next/cache';
import { filterVisibleStripeCharges } from '@/lib/admin-date';
import { fetchSubscriptionLabelsByPaymentIntent } from '@/lib/admin-stripe-charges';
import { stripe } from '@/lib/stripe';

// Lectures Stripe des pages admin, mises en cache pour ne pas appeler l'API à chaque rendu.
// Le webhook Stripe invalide le cache ; le TTL couvre les événements non abonnés.
// Les erreurs ne sont pas mises en cache : l'appel suivant réessaie.
const ADMIN_STRIPE_TAG = 'admin-stripe';
const CACHE_OPTIONS = { revalidate: 300, tags: [ADMIN_STRIPE_TAG] };

export const getCachedDashboardStripe = unstable_cache(
  async (year: number) => {
    // Fenêtres bornées + pagination automatique : sans elles, Stripe ne renvoie que 100 objets
    // et les KPI annuels sont silencieusement tronqués.
    const invoicesSince = Math.floor(new Date(year, 0, 1).getTime() / 1000) - 7 * 86400;
    const chargesSince = Math.floor(Date.now() / 1000) - 30 * 86400;
    const [chargesList, invoicesList] = await Promise.all([
      stripe.charges.list({ limit: 100, created: { gte: chargesSince } }).autoPagingToArray({ limit: 2000 }),
      stripe.invoices.list({ limit: 100, status: 'paid', created: { gte: invoicesSince } }).autoPagingToArray({ limit: 5000 }),
    ]);

    return {
      fetchedAt: new Date().toISOString(),
      charges: chargesList.map((c) => ({
        id: c.id,
        amount: c.amount / 100,
        status: c.status,
        customerId: typeof c.customer === 'string' ? c.customer : null,
        created: c.created,
      })),
      invoices: invoicesList.map((inv) => ({
        id: inv.id as string,
        amount_paid: inv.amount_paid / 100,
        status: inv.status ?? 'paid',
        customerId: typeof inv.customer === 'string' ? inv.customer : null,
        subscriptionId: null,
        created: inv.created,
        paidAt: inv.status_transitions?.paid_at ?? null,
        billingReason: inv.billing_reason ?? null,
      })),
    };
  },
  ['admin-stripe-dashboard'],
  CACHE_OPTIONS,
);

export const getCachedRecentStripeCharges = unstable_cache(
  async () => {
    const list = await stripe.charges.list({ limit: 50 });
    const charges = filterVisibleStripeCharges(list.data.map((c) => ({
      id: c.id,
      amount: c.amount / 100,
      status: c.status,
      created: c.created,
      customerId: typeof c.customer === 'string' ? c.customer : null,
      description: c.description ?? null,
      paymentIntentId: typeof c.payment_intent === 'string' ? c.payment_intent : null,
    })));
    // Une requête Stripe par paiement : c'est la partie la plus coûteuse à mettre en cache.
    const labels = await fetchSubscriptionLabelsByPaymentIntent(
      stripe,
      charges.flatMap((c) => (c.paymentIntentId ? [c.paymentIntentId] : [])),
    );

    return {
      fetchedAt: new Date().toISOString(),
      charges: charges.map((c) => ({
        ...c,
        subscriptionLabel: c.paymentIntentId ? (labels[c.paymentIntentId] ?? null) : null,
      })),
    };
  },
  ['admin-stripe-recent-charges'],
  CACHE_OPTIONS,
);

export function invalidateAdminStripeCache(): void {
  try {
    revalidateTag(ADMIN_STRIPE_TAG, { expire: 0 });
  } catch {
    // Hors contexte Next (tests, scripts) : rien à invalider
  }
}

export function formatStripeFetchedAt(iso: string): string {
  return new Date(iso).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
}
