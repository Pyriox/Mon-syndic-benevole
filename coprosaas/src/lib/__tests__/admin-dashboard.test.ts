import { describe, expect, it } from 'vitest';

import {
  classifyDeadlines, computeBillingMovements, computeFunnel, computeMonthlyAmount, computeMonthlyCash,
  computeSubscriptionStats, computeTrialConversion, countActiveAddonCopros, findOrphanSubscriptions, summarizeStripeBilling,
  type AdminDashboardCopro, type AdminSubscriptionLike,
} from '../admin-dashboard';

describe('findOrphanSubscriptions', () => {
  const sub = (id: string, overrides: Partial<{ status: string; customerId: string; coproId: string; cancelScheduled: boolean }> = {}) => ({
    id, status: 'active', customerId: 'cus-parti', coproId: 'copro-supprimee', cancelScheduled: false, ...overrides,
  });

  it('ne retient que les abonnements facturables rattachés à aucune copropriété', () => {
    const orphans = findOrphanSubscriptions(
      [
        sub('orphelin'),
        sub('par-metadonnee', { coproId: 'c1' }),
        sub('par-client', { customerId: 'cus-1' }),
        sub('sub-1'),
        sub('resilie', { status: 'canceled' }),
        sub('resiliation-prevue', { cancelScheduled: true }),
      ],
      [{ id: 'c1', stripe_customer_id: 'cus-1', stripe_subscription_id: 'sub-1' }],
    );

    expect(orphans.map((item) => item.id)).toEqual(['orphelin']);
  });
});

describe('summarizeStripeBilling', () => {
  it('exclut la première facture payée après essai des renouvellements', () => {
    const metrics = summarizeStripeBilling([
      {
        id: 'inv-trial-conversion',
        amount_paid: 300,
        created: Date.UTC(2026, 0, 15) / 1000,
        billingReason: 'subscription_cycle',
        customerId: 'cus-1',
        subscriptionId: 'sub-1',
      },
      {
        id: 'inv-renewal',
        amount_paid: 300,
        created: Date.UTC(2026, 1, 15) / 1000,
        billingReason: 'subscription_cycle',
        customerId: 'cus-1',
        subscriptionId: 'sub-1',
      },
      {
        id: 'inv-new-sub',
        amount_paid: 399,
        created: Date.UTC(2026, 2, 10) / 1000,
        billingReason: 'subscription_create',
        customerId: 'cus-2',
        subscriptionId: 'sub-2',
      },
    ], (timestamp) => timestamp >= Date.UTC(2026, 0, 1) / 1000);

    expect(metrics.newSubscriptionCount).toBe(2);
    expect(metrics.newSubscriptionCash).toBe(699);
    expect(metrics.renewalCount).toBe(1);
    expect(metrics.renewalCash).toBe(300);
  });
});

const NOW = new Date('2026-12-28T12:00:00Z');
const seconds = (iso: string) => Date.parse(iso) / 1000;

describe('computeMonthlyCash', () => {
  it('garde 12 mois glissants au changement d’année et compare à la même durée un an avant', () => {
    const invoice = (id: string, iso: string, amount: number) => ({
      id, amount_paid: amount, created: seconds(iso), billingReason: null, customerId: null,
    });
    const cash = computeMonthlyCash([
      // 1er janvier 2027 à Paris, encore le 31 décembre en UTC
      invoice('a', '2026-12-31T23:30:00Z', 100),
      invoice('b', '2026-02-10T10:00:00Z', 200),
      invoice('c', '2026-01-10T10:00:00Z', 50),
      invoice('d', '2025-12-10T10:00:00Z', 1000),
      invoice('zero', '2026-12-01T10:00:00Z', 0),
    ], new Date('2027-01-05T12:00:00Z'));

    expect(cash.months.map((month) => month.key)).toContain('2026-02');
    expect(cash.months.at(-1)).toEqual({ key: '2027-01', cash: 100, count: 1 });
    expect(cash.total12).toBe(300);
    // 1000 € avant le 5 janvier 2026 ; les 50 € du 10 janvier tombent après le même point de l'année passée
    expect(cash.previous12).toBe(1000);
  });
});

describe('computeMonthlyAmount', () => {
  const yearly = [{ unitAmount: 36000, quantity: 1, interval: 'year' as const, intervalCount: 1 }];

  it('déduit les remises récurrentes et ignore les remises ponctuelles ou expirées', () => {
    const now = NOW.getTime() / 1000;
    expect(computeMonthlyAmount(yearly, [], now)).toBe(30);
    expect(computeMonthlyAmount(yearly, [{ percentOff: 50, amountOff: null, duration: 'forever', end: null }], now)).toBe(15);
    expect(computeMonthlyAmount(yearly, [{ percentOff: null, amountOff: 12000, duration: 'repeating', end: now + 1000 }], now)).toBe(20);
    expect(computeMonthlyAmount(yearly, [
      { percentOff: 50, amountOff: null, duration: 'once', end: null },
      { percentOff: 50, amountOff: null, duration: 'repeating', end: now - 1000 },
    ], now)).toBe(30);
  });
});

describe('computeSubscriptionStats et computeBillingMovements', () => {
  const sub = (id: string, status: string, extra: Partial<AdminSubscriptionLike> = {}): AdminSubscriptionLike => ({
    id, status, customerId: `cus-${id}`, userId: null, created: seconds('2026-01-01T00:00:00Z'),
    trialEnd: null, endedAt: null, monthlyAmount: 30, ...extra,
  });
  const invoice = (subscriptionId: string, iso: string, amount = 300) => ({
    id: `in-${subscriptionId}-${iso}`, subscriptionId, customerId: null, amount_paid: amount, created: seconds(iso), billingReason: null,
  });
  const exclusions = { excludedCustomerIds: new Set<string>(), excludedUserIds: new Set(['admin-1']) };
  // NOW = 28/12 : la fenêtre de 30 jours commence le 28/11.
  const trial = { created: seconds('2026-12-01T00:00:00Z'), trialEnd: seconds('2026-12-15T00:00:00Z') };
  const subscriptions = [
    sub('fidele', 'active'),
    sub('parti', 'canceled', { endedAt: seconds('2026-12-15T00:00:00Z') }),
    sub('reabonne', 'canceled', { endedAt: seconds('2026-12-15T00:00:00Z') }),
    sub('reabonne-2', 'active', { customerId: 'cus-reabonne', created: seconds('2026-12-16T00:00:00Z') }),
    sub('converti', 'active', trial),
    sub('abandon', 'canceled', { ...trial, endedAt: trial.trialEnd }),
    sub('jamais-paye', 'canceled', { ...trial, endedAt: seconds('2026-12-24T00:00:00Z') }),
    sub('admin', 'active', { userId: 'admin-1' }),
    sub('inacheve', 'incomplete_expired'),
  ];
  const invoices = [
    invoice('fidele', '2026-01-02T00:00:00Z'),
    invoice('parti', '2026-01-02T00:00:00Z'),
    invoice('reabonne', '2026-01-02T00:00:00Z'),
    invoice('reabonne-2', '2026-12-16T00:00:00Z'),
    invoice('converti', '2026-12-15T01:00:00Z'),
    invoice('abandon', '2026-12-01T00:00:00Z', 0),
    invoice('admin', '2026-01-02T00:00:00Z'),
  ];

  it('mesure le churn 30 jours sur les clients payants au début de la fenêtre', () => {
    const stats = computeSubscriptionStats(subscriptions, invoices, { ...exclusions, now: NOW });

    expect(stats).toEqual({ mrr: 90, churned: 1, atStart: 3, churnRate: 33, new30d: 2, cancelled30d: 2 });
  });

  it('classe les mouvements selon l’encaissement réel', () => {
    const movements = computeBillingMovements(subscriptions, invoices, {
      ...exclusions, from: seconds('2026-11-28T00:00:00Z'), to: NOW.getTime() / 1000,
    });

    expect(movements).toEqual({ trials: 3, subscriptions: 2, cancellations: 2, trialCancellations: 2 });
  });
});

describe('computeTrialConversion', () => {
  const trialEnd = seconds('2026-12-10T00:00:00Z');
  const sub = (id: string, status: string, extra: Partial<AdminSubscriptionLike> = {}): AdminSubscriptionLike => ({
    id, status, customerId: `cus-${id}`, userId: null, created: trialEnd - 14 * 86_400,
    trialEnd, endedAt: null, monthlyAmount: 30, ...extra,
  });
  const options = { excludedCustomerIds: new Set<string>(), excludedUserIds: new Set(['admin-1']), now: NOW, windowDays: 90 };
  const invoice = (subscriptionId: string, amount = 300) => ({
    id: `in-${subscriptionId}`, subscriptionId, customerId: null, amount_paid: amount, created: trialEnd, billingReason: null,
  });

  it('compte les essais payés ou perdus, sans les essais en cours ni les comptes admin', () => {
    const stats = computeTrialConversion([
      sub('paye', 'active'),
      sub('paye-puis-parti', 'canceled', { endedAt: seconds('2026-12-20T00:00:00Z') }),
      sub('perdu', 'canceled', { endedAt: trialEnd }),
      sub('jamais-paye', 'canceled', { endedAt: seconds('2026-12-24T00:00:00Z') }),
      sub('annule-tot', 'canceled', { trialEnd: seconds('2027-01-05T00:00:00Z'), endedAt: seconds('2026-12-12T00:00:00Z') }),
      sub('relance', 'canceled', { customerId: 'cus-paye', endedAt: trialEnd }),
      sub('en-cours', 'trialing', { trialEnd: seconds('2027-01-05T00:00:00Z') }),
      sub('ancien', 'active', { trialEnd: seconds('2026-01-05T00:00:00Z') }),
      sub('admin', 'active', { userId: 'admin-1' }),
      sub('sans-essai', 'active', { trialEnd: null }),
    ], [invoice('paye'), invoice('paye-puis-parti'), invoice('ancien'), invoice('admin'), invoice('perdu', 0)], options);

    expect(stats).toEqual({ converted: 2, finished: 5, rate: 40, pending: 0, ongoing: 1 });
  });

  it('met en attente, hors du taux, un essai terminé non encaissé', () => {
    const stats = computeTrialConversion(
      [sub('prelevement', 'active'), sub('impaye', 'past_due'), sub('paye', 'active')],
      [invoice('paye')],
      options,
    );

    expect(stats).toEqual({ converted: 1, finished: 1, rate: 100, pending: 2, ongoing: 0 });
  });

  it('renvoie zéro sans essai terminé', () => {
    expect(computeTrialConversion([], [], options)).toEqual({ converted: 0, finished: 0, rate: 0, pending: 0, ongoing: 0 });
  });
});

describe('classifyDeadlines', () => {
  const copro = (id: string, plan: string | null, days: number, cancel = false): AdminDashboardCopro => ({
    id, nom: id, plan, syndic_id: 'u', stripe_subscription_id: null, lotsCount: 0,
    plan_period_end: new Date(NOW.getTime() + days * 86_400_000).toISOString(),
    plan_cancel_at_period_end: cancel,
  });

  it('range les résiliations programmées à part des renouvellements et des essais', () => {
    const result = classifyDeadlines([
      copro('renouvelle', 'actif', 10),
      copro('essai', 'essai', 5),
      copro('arrete', 'actif', 10, true),
      copro('essai-arrete', 'essai', 5, true),
      copro('lointain', 'actif', 40),
      copro('passe', 'essai', -1),
      copro('inactif', 'inactif', 5),
    ], NOW);

    expect(result.renewals.map((row) => row.id)).toEqual(['renouvelle']);
    expect(result.trials.map((row) => row.id)).toEqual(['essai']);
    expect(result.cancellations.map((row) => row.id)).toEqual(['essai-arrete', 'arrete']);
  });

  it('élargit la fenêtre de renouvellement sans y remettre les résiliations', () => {
    const result = classifyDeadlines(
      [copro('b', 'actif', 25), copro('a', 'actif', 3), copro('arrete', 'actif', 20, true)],
      NOW,
      { renewalDays: 30 },
    );

    expect(result.renewals.map((row) => row.id)).toEqual(['a', 'b']);
  });
});

describe('computeFunnel', () => {
  it('compte chaque étape sur les comptes de départ, pas sur les copropriétés', () => {
    const copro = (syndic_id: string, lotsCount: number, plan: string): AdminDashboardCopro => ({
      id: `${syndic_id}-${lotsCount}`, nom: 'c', syndic_id, plan, lotsCount,
      plan_period_end: null, plan_cancel_at_period_end: null, stripe_subscription_id: null,
    });
    const steps = computeFunnel(['a', 'b', 'c'], [
      copro('a', 3, 'actif'), copro('a', 0, 'inactif'), copro('b', 0, 'inactif'), copro('autre', 9, 'actif'),
    ]);

    expect(steps.map((step) => step.count)).toEqual([3, 2, 1, 1]);
  });
});

describe('countActiveAddonCopros', () => {
  it('compte les copropriétés ayant une option Charges spéciales réellement active', () => {
    const count = countActiveAddonCopros([
      { copropriete_id: 'copro-1', addon_key: 'charges_speciales', status: 'active' },
      { copropriete_id: 'copro-2', addon_key: 'charges_speciales', status: 'trialing' },
      { copropriete_id: 'copro-3', addon_key: 'charges_speciales', status: 'past_due' },
      { copropriete_id: 'copro-4', addon_key: 'charges_speciales', status: 'canceled', cancel_at_period_end: true, current_period_end: '2026-12-31T00:00:00.000Z' },
      { copropriete_id: 'copro-5', addon_key: 'charges_speciales', status: 'canceled', cancel_at_period_end: true, current_period_end: '2026-01-01T00:00:00.000Z' },
      { copropriete_id: 'copro-6', addon_key: 'autre_option', status: 'active' },
      { copropriete_id: 'copro-1', addon_key: 'charges_speciales', status: 'active' },
    ], '2026-04-11T00:00:00.000Z');

    expect(count).toBe(4);
  });
});
