import 'server-only';

import { revalidateTag, unstable_cache } from 'next/cache';
import { computeMonthlyAmount, stripeWindowStart, type AdminPriceItem } from '@/lib/admin-dashboard';
import { filterVisibleStripeCharges } from '@/lib/admin-date';
import { fetchSubscriptionLabelsByPaymentIntent } from '@/lib/admin-stripe-charges';
import { stripe } from '@/lib/stripe';

// Lectures Stripe des pages admin, mises en cache pour ne pas appeler l'API à chaque rendu.
// Le webhook Stripe invalide le cache ; le TTL couvre les événements non abonnés.
// Les erreurs ne sont pas mises en cache : l'appel suivant réessaie.
const ADMIN_STRIPE_TAG = 'admin-stripe';
const CACHE_OPTIONS = { revalidate: 300, tags: [ADMIN_STRIPE_TAG] };

const subscriptionIdOf = (value: string | { id: string } | null | undefined) =>
  (typeof value === 'string' ? value : value?.id ?? null);

export const getCachedDashboardStripe = unstable_cache(
  async (invoicesSince: number) => {
    // Fenêtres bornées + pagination automatique : sans elles, Stripe ne renvoie que 100 objets
    // et les KPI annuels sont silencieusement tronqués.
    const [invoicesList, openList, subscriptionsList] = await Promise.all([
      stripe.invoices.list({ limit: 100, status: 'paid', created: { gte: invoicesSince } }).autoPagingToArray({ limit: 5000 }),
      // Sans borne de date : une facture reste à relancer quel que soit son âge.
      stripe.invoices.list({ limit: 100, status: 'open' }).autoPagingToArray({ limit: 500 }),
      stripe.subscriptions.list({ limit: 100, status: 'all', expand: ['data.discounts.source.coupon'] })
        .autoPagingToArray({ limit: 5000 }),
    ]);
    const nowSeconds = Math.floor(Date.now() / 1000);

    return {
      fetchedAt: new Date().toISOString(),
      invoices: invoicesList.map((inv) => ({
        id: inv.id as string,
        amount_paid: inv.amount_paid / 100,
        status: inv.status ?? 'paid',
        customerId: typeof inv.customer === 'string' ? inv.customer : null,
        subscriptionId: subscriptionIdOf(inv.parent?.subscription_details?.subscription),
        created: inv.created,
        paidAt: inv.status_transitions?.paid_at ?? null,
        billingReason: inv.billing_reason ?? null,
      })),
      // Prélèvement déjà tenté sans succès, ou échéance dépassée ; les plus anciennes d'abord.
      unpaid: openList
        .filter((inv) => inv.amount_remaining > 0 && (inv.attempt_count > 0 || (inv.due_date != null && inv.due_date < nowSeconds)))
        .map((inv) => ({
          id: inv.id as string,
          amountDue: inv.amount_remaining / 100,
          customerId: typeof inv.customer === 'string' ? inv.customer : null,
          created: inv.created,
          url: inv.hosted_invoice_url ?? null,
        }))
        .sort((a, b) => a.created - b.created),
      subscriptions: subscriptionsList.map((sub) => ({
        id: sub.id,
        status: sub.status as string,
        customerId: typeof sub.customer === 'string' ? sub.customer : sub.customer.id,
        userId: sub.metadata?.supabase_user_id ?? null,
        coproId: sub.metadata?.copropriete_id ?? null,
        cancelScheduled: Boolean(sub.cancel_at_period_end || sub.cancel_at),
        created: sub.created,
        trialEnd: sub.trial_end,
        endedAt: sub.ended_at,
        monthlyAmount: computeMonthlyAmount(
          sub.items.data.map((item) => ({
            unitAmount: item.price.unit_amount ?? 0,
            quantity: item.quantity ?? 1,
            interval: (item.price.recurring?.interval ?? 'month') as AdminPriceItem['interval'],
            intervalCount: item.price.recurring?.interval_count ?? 1,
          })),
          sub.discounts.flatMap((discount) => {
            if (typeof discount === 'string') return [];
            const coupon = discount.source?.coupon;
            if (!coupon || typeof coupon === 'string') return [];
            return [{ percentOff: coupon.percent_off, amountOff: coupon.amount_off, duration: coupon.duration, end: discount.end }];
          }),
          nowSeconds,
        ),
      })),
    };
  },
  ['admin-stripe-dashboard-v5'],
  CACHE_OPTIONS,
);

/** `null` si Stripe est indisponible. */
export async function loadDashboardStripe(now = new Date()) {
  try {
    return await getCachedDashboardStripe(stripeWindowStart(now));
  } catch (error) {
    console.error('[admin] Stripe indisponible :', error);
    return null;
  }
}

export const getCachedRecentStripeCharges = unstable_cache(
  async () => {
    const list = await stripe.charges.list({ limit: 50 });
    const charges = filterVisibleStripeCharges(list.data.map((c) => ({
      id: c.id,
      amount: c.amount / 100,
      amountRefunded: c.amount_refunded / 100,
      disputed: c.disputed,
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
  ['admin-stripe-recent-charges-v2'],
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
