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
  const wanted = new Set(paymentIntentIds);
  const labels: Record<string, string> = {};
  if (wanted.size === 0) return labels;

  // Une lecture groupée des règlements de factures récents plutôt qu'un appel par paiement.
  // Le libellé est accessoire : son échec ne doit pas masquer les paiements.
  try {
    const payments = await stripe.invoicePayments
      .list({ limit: 100, expand: ['data.invoice'] })
      .autoPagingToArray({ limit: 200 });
    for (const { payment, invoice } of payments) {
      const intent = typeof payment.payment_intent === 'string' ? payment.payment_intent : payment.payment_intent?.id;
      if (!intent || !wanted.has(intent) || !invoice || typeof invoice === 'string' || !('lines' in invoice)) continue;
      const label = getInvoiceSubscriptionLabel(invoice.lines?.data ?? []);
      if (label) labels[intent] = label;
    }
  } catch (error) {
    console.error('[admin] Libellés des paiements indisponibles :', error);
  }
  return labels;
}
