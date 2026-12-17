import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/stripe', () => ({
  getPlanIdFromPrice: (price: string) => (price === 'price_confort' ? 'confort' : null),
  getAddonKeyFromPrice: (price: string) => (price === 'price_addon' ? 'charges_speciales' : null),
}));

import { getInvoiceSubscriptionLabel } from '../admin-stripe-charges';

const line = (price: string, description: string | null = null) => ({
  description,
  pricing: { price_details: { price } },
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
