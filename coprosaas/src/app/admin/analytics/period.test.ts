import { describe, expect, it } from 'vitest';
import { buildPeriodReport, parsePeriod, periodVariation, type PeriodEvent } from './period';

const nowMs = Date.parse('2026-04-23T12:00:00.000Z');
const day = (n: number) => new Date(nowMs - n * 86_400_000).toISOString();
const ev = (event_type: string, daysAgo: number, user: string): PeriodEvent => ({
  event_type, created_at: day(daysAgo), user_email: `${user}@example.com`, user_id: user,
});

function build(overrides: Partial<Parameters<typeof buildPeriodReport>[0]> = {}) {
  return buildPeriodReport({
    events: [], copros: [], adminUserIds: new Set(), paidUserEmails: new Set(),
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
        ev('subscription_cancelled', 3, 'payer'), ev('subscription_cancelled', 4, 'essai'),
      ],
      copros: [{ created_at: day(1), syndic_id: 'admin' }, { created_at: day(40), syndic_id: 'c' }],
      adminUserIds: new Set(['admin']),
      paidUserEmails: new Set(['payer@example.com']),
    });

    expect(report.current).toMatchObject({ registrations: 2, onboarding: 0, cancellations: 1, trialCancellations: 1 });
    expect(report.previous).toMatchObject({ registrations: 1, onboarding: 1 });
    expect(report.last24h.registrations).toBe(1);
  });

  it('calcule inscription → copro et copro → essai sur la cohorte de la période', () => {
    const report = build({
      events: [ev('user_registered', 3, 'u1'), ev('user_registered', 2, 'u2'), ev('trial_started', 1, 'u1')],
      copros: [{ created_at: day(2), syndic_id: 'u1' }, { created_at: day(2), syndic_id: 'u3' }],
      syndicIdsWithCopro: new Set(['u1']),
    });

    expect(report.conversion).toMatchObject({ signupToOnboarding: 50, onboardingToTrial: 50 });
    expect(report.blockedAtOnboarding).toBe(1);
  });

  it('borne la conversion essai → payant et ignore une souscription antérieure à l’essai', () => {
    const report = build({
      events: [
        ev('subscription_created', 6, 'a'), ev('trial_started', 5, 'a'),
        ev('trial_started', 4, 'b'), ev('subscription_created', 3, 'b'),
        ev('subscription_created', 2, 'ancien-essai'),
      ],
    });

    expect(report.conversion.trialToPaid).toBe(50);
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
  });
});
