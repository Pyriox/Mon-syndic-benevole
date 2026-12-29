import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/stripe', () => ({
  getPlanIdFromPrice: (price: string) => (price === 'price_confort' ? 'confort' : null),
  getAddonKeyFromPrice: (price: string) => (price === 'price_addon' ? 'charges_speciales' : null),
}));

import { describeCharge, fetchSubscriptionLabelsByPaymentIntent, getInvoiceSubscriptionLabel } from '../admin-stripe-charges';

const line = (price: string, description: string | null = null) => ({
  description,
  pricing: { price_details: { price } },
});

describe('describeCharge', () => {
  const charge = { status: 'succeeded', amount: 360, amountRefunded: 0, disputed: false };

  it('ne présente pas comme réussi un paiement remboursé, contesté ou en attente', () => {
    expect(describeCharge({ ...charge, amountRefunded: 360 }).label).toBe('Remboursé');
    expect(describeCharge({ ...charge, amountRefunded: 100 }).label).toBe('Remboursé en partie');
    expect(describeCharge({ ...charge, disputed: true }).label).toBe('Contesté');
    expect(describeCharge({ ...charge, status: 'pending' }).label).toBe('En attente');
    expect(describeCharge(charge).label).toBe('Réussi');
  });
});

describe('fetchSubscriptionLabelsByPaymentIntent', () => {
  it('nomme les paiements demandés en une seule lecture groupée', async () => {
    const payment = (intent: string, price: string) => ({
      payment: { payment_intent: intent },
      invoice: { lines: { data: [line(price)] } },
    });
    const list = vi.fn(() => ({ autoPagingToArray: async () => [payment('pi_1', 'price_confort'), payment('pi_autre', 'price_addon')] }));

    const labels = await fetchSubscriptionLabelsByPaymentIntent({ invoicePayments: { list } } as never, ['pi_1']);

    expect(labels).toEqual({ pi_1: 'Confort' });
    expect(list).toHaveBeenCalledTimes(1);
  });
});

describe('getInvoiceSubscriptionLabel', () => {
  it('nomme le plan et l\'option facturés', () => {
    expect(getInvoiceSubscriptionLabel([line('price_confort'), line('price_addon')])).toBe(
      'Confort + Option Charges spéciales',
    );
  });

  it('retombe sur la description de la ligne pour un prix inconnu', () => {
    expect(getInvoiceSubscriptionLabel([line('price_x', '1 × Ancien plan')])).toBe('1 × Ancien plan');
  });

  it('retourne null sans ligne exploitable', () => {
    expect(getInvoiceSubscriptionLabel([])).toBeNull();
  });
});
