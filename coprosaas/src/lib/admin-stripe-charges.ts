import type Stripe from 'stripe';
import { getAddonKeyFromPrice, getPlanIdFromPrice } from '@/lib/stripe';

const PLAN_LABELS: Record<string, string> = {
  essentiel: 'Essentiel',
  confort: 'Confort',
  illimite: 'Illimité',
};

const ADDON_LABELS: Record<string, string> = {
  charges_speciales: 'Option Charges spéciales',
};

type InvoiceLineLike = {
  description?: string | null;
  pricing?: {
    price_details?: { price?: string | { id?: string | null; nickname?: string | null; lookup_key?: string | null; metadata?: Record<string, string> | null } };
  } | null;
};

export function getInvoiceSubscriptionLabel(lines: InvoiceLineLike[]): string | null {
  const labels: string[] = [];

  for (const line of lines) {
    const price = line.pricing?.price_details?.price;
    const planId = price ? getPlanIdFromPrice(price) : null;
    const addonKey = !planId && price ? getAddonKeyFromPrice(price) : null;
    const label = planId
      ? PLAN_LABELS[planId]
      : addonKey
        ? ADDON_LABELS[addonKey]
        : line.description?.trim();
    if (label && !labels.includes(label)) labels.push(label);
  }

  return labels.length > 0 ? labels.join(' + ') : null;
}

export type ChargeState = { label: string; tone: 'green' | 'amber' | 'red' | 'gray' };

/** Un paiement « réussi » chez Stripe le reste après remboursement ou contestation. */
export function describeCharge(charge: { status: string; amount: number; amountRefunded: number; disputed: boolean }): ChargeState {
  if (charge.disputed) return { label: 'Contesté', tone: 'red' };
  if (charge.status === 'failed') return { label: 'Échoué', tone: 'red' };
  if (charge.status === 'pending') return { label: 'En attente', tone: 'amber' };
  if (charge.amountRefunded > 0) {
    return charge.amountRefunded >= charge.amount
      ? { label: 'Remboursé', tone: 'gray' }
      : { label: 'Remboursé en partie', tone: 'amber' };
  }
  return charge.status === 'succeeded' ? { label: 'Réussi', tone: 'green' } : { label: charge.status, tone: 'gray' };
}

// Retourne l'abonnement facturé par paiement (clé : id du PaymentIntent).
export async function fetchSubscriptionLabelsByPaymentIntent(
  stripe: Stripe,
  paymentIntentIds: string[],
): Promise<Record<string, string>> {
  const uniqueIds = [...new Set(paymentIntentIds)];
  const results = await Promise.allSettled(
    uniqueIds.map(async (paymentIntentId) => {
      const payments = await stripe.invoicePayments.list({
        payment: { type: 'payment_intent', payment_intent: paymentIntentId },
        expand: ['data.invoice'],
        limit: 1,
      });
      const invoice = payments.data[0]?.invoice;
      if (!invoice || typeof invoice === 'string' || !('lines' in invoice)) return null;
      return getInvoiceSubscriptionLabel(invoice.lines?.data ?? []);
    }),
  );

  const labels: Record<string, string> = {};
  results.forEach((result, index) => {
    if (result.status === 'fulfilled' && result.value) labels[uniqueIds[index]] = result.value;
  });
  return labels;
}
