import { describe, expect, it } from 'vitest';
import type { StripeBilling } from '@/lib/admin-dashboard';
import { buildPeriodReport, parsePeriod, periodVariation, type PeriodEvent } from './period';

const nowMs = Date.parse('2026-04-23T12:00:00.000Z');
const day = (n: number) => new Date(nowMs - n * 86_400_000).toISOString();
const ev = (event_type: string, daysAgo: number, user: string): PeriodEvent => ({
  event_type, created_at: day(daysAgo), user_email: `${user}@example.com`, user_id: user,
});

const seconds = (daysAgo: number) => nowMs / 1000 - daysAgo * 86_400;
const subscription = (id: string, createdDaysAgo: number, extra: Partial<StripeBilling['subscriptions'][number]> = {}) => ({
  id, status: 'active', customerId: `cus-${id}`, userId: id, created: seconds(createdDaysAgo),
  trialEnd: seconds(createdDaysAgo - 14), endedAt: null, monthlyAmount: 30, ...extra,
});
const invoice = (subscriptionId: string, daysAgo: number) => ({
  id: `in-${subscriptionId}`, subscriptionId, customerId: null, amount_paid: 300, created: seconds(daysAgo), billingReason: null,
});
const billing = (subscriptions: StripeBilling['subscriptions'], invoices: StripeBilling['invoices'] = []): StripeBilling => ({
  subscriptions, invoices, excludedCustomerIds: new Set(), excludedUserIds: new Set(),
});

function build(overrides: Partial<Parameters<typeof buildPeriodReport>[0]> = {}) {
  return buildPeriodReport({
    events: [], copros: [], adminUserIds: new Set(), billing: billing([]),
    syndicIdsWithCopro: new Set(), nowMs, days: 7, ...overrides,
  });
}

describe('buildPeriodReport', () => {
  it('compare la période à la précédente, hors comptes admin', () => {
    const report = build({
      days: 30,
      events: [
        ev('user_registered', 1, 'a'), ev('user_registered', 20, 'b'), ev('user_registered', 45, 'c'),
        ev('user_registered', 2, 'admin'),
      ],
      copros: [{ created_at: day(1), syndic_id: 'admin' }, { created_at: day(40), syndic_id: 'c' }],
      adminUserIds: new Set(['admin']),
      billing: billing(
        [
          subscription('payeur', 100, { status: 'canceled', endedAt: seconds(3) }),
          subscription('essai', 10, { status: 'canceled', endedAt: seconds(4) }),
        ],
        [invoice('payeur', 86)],
      ),
    });

    expect(report.current).toMatchObject({ registrations: 2, onboarding: 0, cancellations: 1, trialCancellations: 1 });
    expect(report.previous).toMatchObject({ registrations: 1, onboarding: 1 });
    expect(report.last24h.registrations).toBe(1);
  });

  it('calcule inscription → copro et copro → essai sur la cohorte de la période', () => {
    const report = build({
      events: [ev('user_registered', 3, 'u1'), ev('user_registered', 2, 'u2')],
      copros: [{ created_at: day(2), syndic_id: 'u1' }, { created_at: day(2), syndic_id: 'u3' }],
      syndicIdsWithCopro: new Set(['u1']),
      billing: billing([subscription('u1', 1)]),
    });

    expect(report.conversion).toMatchObject({ signupToOnboarding: 50, onboardingToTrial: 50 });
    expect(report.blockedAtOnboarding).toBe(1);
  });

  it('mesure essai → payant sur les essais terminés pendant la période, même courte', () => {
    const report = build({
      billing: billing(
        [subscription('paye', 16), subscription('perdu', 17, { status: 'canceled', endedAt: seconds(3) })],
        [invoice('paye', 2)],
      ),
    });

    expect(report.conversion.trialToPaid).toBe(50);
    expect(report.current).toMatchObject({ trials: 0, subscriptions: 1 });
  });

  it('laisse vides les indicateurs de facturation quand Stripe est indisponible', () => {
    const report = build({ billing: null });

    expect(report.current).toMatchObject({ registrations: 0, trials: null, subscriptions: null, cancellations: null });
    expect(report.conversion).toMatchObject({ onboardingToTrial: null, trialToPaid: null });
  });

  it('ne compte pas les copropriétaires invités comme des inscrits', () => {
    const report = build({
      events: [ev('user_registered', 3, 'syndic'), { ...ev('user_registered', 2, 'invite'), source: 'invitation' }],
      syndicIdsWithCopro: new Set(['syndic']),
    });

    expect(report.current.registrations).toBe(1);
    expect(report.blockedAtOnboarding).toBe(0);
    expect(report.conversion.signupToOnboarding).toBe(100);
  });

  it('n’accepte que les périodes proposées', () => {
    expect([parsePeriod('30'), parsePeriod('90'), parsePeriod('365'), parsePeriod(undefined)]).toEqual([30, 90, 7, 7]);
    expect(periodVariation(3, 2)).toBe(50);
    expect(periodVariation(3, 0)).toBeNull();
    expect(periodVariation(null, 2)).toBeNull();
  });
});
