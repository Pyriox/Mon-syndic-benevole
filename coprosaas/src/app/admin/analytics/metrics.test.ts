import { describe, expect, it } from 'vitest';

import type { Ga4AdminAnalytics } from '@/lib/ga4-admin';

import {
  buildAdminAnalyticsMetrics,
  type AdminRow,
  type CoproActivityRow,
  type PlanDistributionRow,
  type ProfileActivityRow,
  type RecentFeedEvent,
  type SessionRow,
  type UserEventRow,
} from './metrics';

function createAnalyticsStub(): Ga4AdminAnalytics {
  return {
    configured: true,
    propertyId: '1234',
    fetchedAt: '2026-04-23T12:00:00.000Z',
    missingVars: [],
    error: null,
    last7d: { activeUsers: 10, sessions: 20, pageViews: 30 },
    last30d: { activeUsers: 50, sessions: 80, pageViews: 120 },
    businessEvents7d: { sign_up: 2, sign_up_anonymous: 1, login: 3, login_anonymous: 2, begin_checkout: 4, purchase: 1, onboarding_complete: 2, dashboard_page_view: 8 },
    businessEvents30d: { sign_up: 5, sign_up_anonymous: 2, login: 7, login_anonymous: 4, begin_checkout: 9, purchase: 3, onboarding_complete: 4, dashboard_page_view: 20 },
    topPages: [],
    topEvents: [],
    internalPlatformPages: [],
    consentStates: [],
    deviceCategories: [],
    notes: [],
  };
}

describe('buildAdminAnalyticsMetrics', () => {
  it('exclut les admins par user_id et filtre les copros créées par des admins', () => {
    const nowMs = Date.parse('2026-04-23T12:00:00.000Z');
    const adminRows: AdminRow[] = [{ user_id: 'admin-2' }];
    const recentUserEvents: UserEventRow[] = [
      { event_type: 'login_success', created_at: '2026-04-22T10:00:00.000Z', user_email: 'client@example.com', user_id: 'user-1' },
      { event_type: 'login_success', created_at: '2026-04-22T11:00:00.000Z', user_email: 'someone@example.com', user_id: 'admin-2' },
      { event_type: 'user_registered', created_at: '2026-04-21T10:00:00.000Z', user_email: 'admin-secondary@example.com', user_id: 'admin-2' },
      { event_type: 'begin_checkout', created_at: '2026-04-20T10:00:00.000Z', user_email: 'client@example.com', user_id: 'user-1' },
      { event_type: 'trial_started', created_at: '2026-04-19T10:00:00.000Z', user_email: 'client@example.com', user_id: 'user-1' },
      { event_type: 'subscription_created', created_at: '2026-04-18T10:00:00.000Z', user_email: 'client@example.com', user_id: 'user-1' },
    ];
    const recentCopros: CoproActivityRow[] = [
      { created_at: '2026-04-22T09:00:00.000Z', syndic_id: 'user-1' },
      { created_at: '2026-04-21T09:00:00.000Z', syndic_id: 'admin-2' },
    ];
    const recentProfiles: ProfileActivityRow[] = [
      { id: 'user-1', full_name: 'Client Actif', last_active_at: '2026-04-23T11:00:00.000Z' },
      { id: 'admin-2', full_name: 'Admin Interne', last_active_at: '2026-04-23T11:30:00.000Z' },
    ];

    const metrics = buildAdminAnalyticsMetrics({
      analytics: createAnalyticsStub(),
      recentUserEvents,
      billingAlertEvents: [] as UserEventRow[],
      recentCopros,
      recentProfiles,
      adminRows,
      activeUsersCount: 1,
      activePlanRows: [] as PlanDistributionRow[],
      activeTrialsCount: 0,
      sessionRows: [] as SessionRow[],
      recentFeedEvents: [] as RecentFeedEvent[],
      paidUserEmails: new Set<string>(),
      syndicIdsWithCopro: new Set<string>(),
      nowMs,
    });

    expect(metrics.internalRegistrations30d).toBe(0);
    expect(metrics.internalOnboarding30d).toBe(1);
    expect(metrics.internalActiveTotalCount).toBe(1);
    // trend: all prev7d events are outside the 14d window → prev = 0, pct = null
    expect(metrics.trendRegistrations.pct).toBeNull();
    // new fields
    expect(metrics.churnRate30d).toBeNull(); // no active subscriptions
    expect(metrics.blockedAtOnboarding30d).toBe(0); // registrations(0) - copros(1) → max(0, -1) = 0
    expect(metrics.sessionsCompletedPct).toBeNull(); // no sessions
  });
});

describe('buildAdminAnalyticsMetrics — churn, funnel par cohorte, MRR', () => {
  const nowMs = Date.parse('2026-04-23T12:00:00.000Z');
  const day = (n: number) => new Date(nowMs - n * 86_400_000).toISOString();
  const ev = (event_type: string, daysAgo: number, user: string): UserEventRow => ({
    event_type, created_at: day(daysAgo), user_email: `${user}@example.com`, user_id: user,
  });

  function build(overrides: Partial<Parameters<typeof buildAdminAnalyticsMetrics>[0]> = {}) {
    return buildAdminAnalyticsMetrics({
      analytics: createAnalyticsStub(),
      recentUserEvents: [],
      billingAlertEvents: [],
      recentCopros: [],
      recentProfiles: [],
      adminRows: [],
      activeUsersCount: 0,
      activePlanRows: [],
      activeTrialsCount: 0,
      sessionRows: [],
      recentFeedEvents: [],
      paidUserEmails: new Set<string>(),
      syndicIdsWithCopro: new Set<string>(),
      nowMs,
      ...overrides,
    });
  }

  it('calcule le MRR/ARR avec les tarifs du dashboard et isole les plans sans tarif', () => {
    const metrics = build({
      activePlanRows: [
        { plan_id: 'essentiel', syndic_id: null },
        { plan_id: 'illimite', syndic_id: null },
        { plan_id: 'legacy_x', syndic_id: null },
        { plan_id: 'confort', syndic_id: 'admin-1' },
      ],
      adminRows: [{ user_id: 'admin-1' }],
    });

    expect(metrics.mrrEstimate).toBe(30 + 80);
    expect(metrics.arrEstimate).toBe(360 + 960);
    expect(metrics.activeSubscriptions).toBe(3);
    expect(metrics.unpricedSubscriptions).toBe(1);
  });

  it('mesure le churn sur le stock de début de période, hors abonnements créés puis résiliés dans la fenêtre', () => {
    // Début de période : 10 actifs maintenant − 2 créés + 3 résiliés = 11. Un des résiliés vient des nouveaux.
    const metrics = build({
      activePlanRows: Array.from({ length: 10 }, () => ({ plan_id: 'essentiel', syndic_id: null })),
      recentUserEvents: [ev('subscription_created', 5, 'new-1'), ev('subscription_created', 4, 'new-2')],
      billingAlertEvents: [
        ev('subscription_cancelled', 3, 'old-1'),
        ev('subscription_cancelled', 2, 'old-2'),
        ev('subscription_cancelled', 1, 'new-1'),
      ],
      paidUserEmails: new Set(['old-1@example.com', 'old-2@example.com', 'new-1@example.com']),
    });

    expect(metrics.subscriptionCancelled30d).toBe(3);
    expect(metrics.churnRate30d).toBe(Math.round((2 / 11) * 100));
  });

  it('borne la conversion essai → payant à 100 % même si des abonnements viennent d’essais antérieurs', () => {
    const metrics = build({
      recentUserEvents: [
        ev('trial_started', 10, 'a'),
        ev('subscription_created', 8, 'a'),
        ev('subscription_created', 7, 'old-trial-1'),
        ev('subscription_created', 6, 'old-trial-2'),
        ev('trial_started', 5, 'b'),
      ],
    });

    // 3 abonnements pour 2 essais en volume brut (150 %) ; en cohorte : seul « a » a converti sur 2 essais
    expect(metrics.trialToPaidRate30d).toBe(50);
  });

  it('ignore une souscription antérieure à l’essai et calcule le passage checkout → essai par utilisateur', () => {
    const metrics = build({
      recentUserEvents: [
        ev('subscription_created', 6, 'a'),
        ev('begin_checkout', 5, 'a'),
        ev('begin_checkout', 4, 'b'),
        ev('trial_started', 3, 'b'),
        ev('trial_started', 2, 'stranger'),
      ],
    });

    // a : essai jamais démarré après son checkout ; b : converti ; « stranger » n'a pas fait de checkout
    expect(metrics.conversionCheckoutToTrial7d).toBe(50);
  });

  it('calcule inscription → onboarding et onboarding → essai sur la cohorte 7j', () => {
    const metrics = build({
      recentUserEvents: [
        ev('user_registered', 3, 'u1'),
        ev('user_registered', 2, 'u2'),
        ev('trial_started', 1, 'u1'),
      ],
      recentCopros: [{ created_at: day(2), syndic_id: 'u1' }, { created_at: day(2), syndic_id: 'u3' }],
      syndicIdsWithCopro: new Set(['u1']),
    });

    expect(metrics.conversionSignupToOnboarding7d).toBe(50);
    expect(metrics.conversionOnboardingToTrial7d).toBe(50);
  });
});