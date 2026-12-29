import { describe, expect, it } from 'vitest';

import type { Ga4AdminAnalytics } from '@/lib/ga4-admin';

import {
  buildAdminAnalyticsMetrics,
  type AdminRow,
  type CoproActivityRow,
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
      activePlanRows: [],
      activeTrialRows: [],
      sessionRows: [] as SessionRow[],
      recentFeedEvents: [] as RecentFeedEvent[],
      billing: null,
      nowMs,
    });

    const volume30d = (label: string) => metrics.internalMetrics.find((item) => item.label === label)?.value30d;
    expect(volume30d('Inscriptions')).toBe(0);
    expect(volume30d('Copros creees')).toBe(1);
    expect(metrics.internalActiveTotalCount).toBe(1);
    expect(metrics.churn).toBeNull();
    expect(metrics.sessionsCompletedPct).toBeNull(); // no sessions
  });
});

describe('buildAdminAnalyticsMetrics — facturation et exclusions', () => {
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
      activeTrialRows: [],
      sessionRows: [],
      recentFeedEvents: [],
      billing: null,
      nowMs,
      ...overrides,
    });
  }

  it('ne compte ni les invités dans les inscriptions ni les copropriétés des admins dans les essais', () => {
    const metrics = build({
      recentUserEvents: [ev('user_registered', 2, 'syndic'), { ...ev('user_registered', 1, 'invite'), source: 'invitation' }],
      activeTrialRows: [{ syndic_id: 'syndic' }, { syndic_id: 'admin-1' }],
      adminRows: [{ user_id: 'admin-1' }],
    });

    expect(metrics.internalMetrics.find((item) => item.label === 'Inscriptions')?.value30d).toBe(1);
    expect(metrics.activeTrials).toBe(1);
  });

  it('n’invente aucun chiffre de facturation quand Stripe est indisponible', () => {
    const metrics = build({ activePlanRows: [{ syndic_id: 'a' }, { syndic_id: 'admin-1' }], adminRows: [{ user_id: 'admin-1' }] });

    expect(metrics).toMatchObject({
      mrr: null, arr: null, churn: null, trialConversion: null,
      subscriptionCancelled30d: null, trialCancelled30d: null, activeSubscriptions: 1,
    });
    expect(metrics.stripeMetrics.every((item) => item.value30d === null)).toBe(true);
  });

  it('reprend le MRR et la conversion calculés depuis Stripe', () => {
    const seconds = (daysAgo: number) => nowMs / 1000 - daysAgo * 86_400;
    const metrics = build({
      billing: {
        excludedCustomerIds: new Set(),
        excludedUserIds: new Set(),
        subscriptions: [{
          id: 'sub-1', status: 'active', customerId: 'cus-1', userId: 'a', created: seconds(20),
          trialEnd: seconds(6), endedAt: null, monthlyAmount: 45,
        }],
        invoices: [{ id: 'in-1', subscriptionId: 'sub-1', customerId: 'cus-1', amount_paid: 540, created: seconds(6), billingReason: null }],
      },
    });

    expect(metrics).toMatchObject({ mrr: 45, arr: 540, subscriptionCancelled30d: 0 });
    expect(metrics.trialConversion).toMatchObject({ converted: 1, finished: 1, rate: 100 });
  });
});