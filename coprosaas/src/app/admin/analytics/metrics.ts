import { computeBillingMovements, computeSubscriptionStats, computeTrialConversion, TRIAL_CONVERSION_DAYS, type StripeBilling } from '@/lib/admin-dashboard';
import type { Ga4AdminAnalytics } from '@/lib/ga4-admin';
import { excludeAdminEvents, excludeInvitedSignups } from './cohort';

// ── Types d'entrée ──────────────────────────────────────────────

export type UserEventRow = {
  event_type: string;
  created_at: string | null;
  user_email: string | null;
  user_id: string | null;
  source?: string | null;
};

export type CoproActivityRow = {
  created_at: string | null;
  syndic_id: string | null;
};

export type ProfileActivityRow = {
  id: string;
  full_name: string | null;
  last_active_at: string | null;
};

export type AdminRow = {
  user_id: string;
};

export type SessionRow = {
  started_at: string | null;
  ended_at: string | null;
  last_activity_at: string | null;
  user_id: string | null;
};

export type RecentFeedEvent = {
  event_type: string;
  created_at: string | null;
  user_email: string | null;
  user_id: string | null;
  label: string | null;
  severity: string | null;
};

// ── Types de sortie ─────────────────────────────────────────────

export type SourceMetric = {
  label: string;
  value7d: number | null;
  value30d: number | null;
  source: string;
};

export type TrendValue = {
  current: number;
  prev: number;
  /** +/- percentage points, null if prev is 0 */
  pct: number | null;
};

export type AdminAnalyticsMetrics = {
  // ── Revenue & Billing (Stripe ; `null` quand Stripe est indisponible)
  arr: number | null;
  mrr: number | null;
  activeSubscriptions: number;
  activeTrials: number;
  trialConversion: ReturnType<typeof computeTrialConversion> | null;
  churn: { rate: number; churned: number; atStart: number } | null;
  paymentFailed7d: number;
  paymentFailed30d: number;
  subscriptionCancelled7d: number | null;
  subscriptionCancelled30d: number | null;
  trialCancelled7d: number | null;
  trialCancelled30d: number | null;

  // ── Engagement
  internalActive24h: number;
  internalActive7d: number;
  internalActive30d: number;
  internalActiveTotalCount: number;
  sessionsTotal7d: number;
  avgSessionDurationMinutes: number | null;

  // ── GA4 web
  gaWebUsers7d: number;
  gaWebUsers30d: number;
  gaWebSessions7d: number;
  gaWebPageViews7d: number;
  dashboardPageViews7d: number;
  dashboardPageViews30d: number;

  // ── Trend (7j actuel vs 7j precedents)
  trendActive: TrendValue;

  // ── Retention
  sessionsCompletedPct: number | null;

  // ── Feed activite
  recentFeedEvents: RecentFeedEvent[];

  // ── Diagnostics bruts
  gaMetrics: SourceMetric[];
  internalMetrics: SourceMetric[];
  stripeMetrics: SourceMetric[];
};

// ── Helpers ─────────────────────────────────────────────────────

function countSinceDateValues(values: Array<string | null | undefined>, sinceMs: number) {
  return values.reduce((sum, value) => {
    const parsed = value ? Date.parse(value) : Number.NaN;
    return Number.isFinite(parsed) && parsed >= sinceMs ? sum + 1 : sum;
  }, 0);
}

function countBetweenDates(values: Array<string | null | undefined>, fromMs: number, toMs: number) {
  return values.reduce((sum, value) => {
    const parsed = value ? Date.parse(value) : Number.NaN;
    return Number.isFinite(parsed) && parsed >= fromMs && parsed < toMs ? sum + 1 : sum;
  }, 0);
}

function makeTrend(current: number, prev: number): TrendValue {
  return {
    current,
    prev,
    pct: prev > 0 ? Math.round(((current - prev) / prev) * 100) : null,
  };
}

// ── Fonction principale ─────────────────────────────────────────

export function buildAdminAnalyticsMetrics({
  analytics,
  recentUserEvents,
  billingAlertEvents,
  recentCopros,
  recentProfiles,
  adminRows,
  activeUsersCount,
  activePlanRows,
  activeTrialRows,
  sessionRows,
  recentFeedEvents,
  billing,
  nowMs,
}: {
  analytics: Ga4AdminAnalytics;
  recentUserEvents: UserEventRow[];
  billingAlertEvents: UserEventRow[];
  recentCopros: CoproActivityRow[];
  recentProfiles: ProfileActivityRow[];
  adminRows: AdminRow[];
  activeUsersCount: number;
  activePlanRows: Array<{ syndic_id: string | null }>;
  activeTrialRows: Array<{ syndic_id: string | null }>;
  sessionRows: SessionRow[];
  recentFeedEvents: RecentFeedEvent[];
  billing: StripeBilling | null;
  nowMs: number;
}): AdminAnalyticsMetrics {
  const last24hMs = nowMs - 24 * 60 * 60 * 1000;
  const last7dMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  const last14dMs = nowMs - 14 * 24 * 60 * 60 * 1000;
  const last30dMs = nowMs - 30 * 24 * 60 * 60 * 1000;
  const adminUserIds = new Set(adminRows.map((row) => row.user_id));

  const filteredUserEvents = excludeInvitedSignups(excludeAdminEvents(recentUserEvents, adminUserIds));
  const paymentFailedEvents = excludeAdminEvents(billingAlertEvents, adminUserIds)
    .filter((e) => e.event_type === 'payment_failed');
  const filteredFeedEvents = excludeAdminEvents(recentFeedEvents, adminUserIds);
  const filteredCopros = recentCopros.filter((copro) => !copro.syndic_id || !adminUserIds.has(copro.syndic_id));
  const activeProfiles = recentProfiles.filter((profile) => !adminUserIds.has(profile.id) && !!profile.last_active_at);

  const isClient = (row: { syndic_id: string | null }) => !row.syndic_id || !adminUserIds.has(row.syndic_id);
  const activeSubscriptions = activePlanRows.filter(isClient).length;
  const activeTrials = activeTrialRows.filter(isClient).length;

  // Facturation : mêmes calculs Stripe que le tableau de bord.
  const now = new Date(nowMs);
  const stats = billing ? computeSubscriptionStats(billing.subscriptions, billing.invoices, { ...billing, now }) : null;
  const trialConversion = billing
    ? computeTrialConversion(billing.subscriptions, billing.invoices, { ...billing, now, windowDays: TRIAL_CONVERSION_DAYS })
    : null;
  const movementsSince = (sinceMs: number) => (billing
    ? computeBillingMovements(billing.subscriptions, billing.invoices, { ...billing, from: sinceMs / 1000, to: nowMs / 1000 + 1 })
    : null);
  const movements7d = movementsSince(last7dMs);
  const movements30d = movementsSince(last30dMs);

  const paymentFailed7d = countSinceDateValues(paymentFailedEvents.map((e) => e.created_at), last7dMs);
  const paymentFailed30d = paymentFailedEvents.length;

  // Acquisition
  const registrationEvents = filteredUserEvents.filter((e) => e.event_type === 'user_registered');
  const checkoutEvents = filteredUserEvents.filter((e) => e.event_type === 'begin_checkout');

  // Engagement
  const internalActive30d = activeUsersCount; // use the server-side COUNT query (full 30d window)
  const internalActive7d = countSinceDateValues(activeProfiles.map((p) => p.last_active_at), last7dMs);
  const internalActive24h = countSinceDateValues(activeProfiles.map((p) => p.last_active_at), last24hMs);
  const internalActivePrev7d = countBetweenDates(activeProfiles.map((p) => p.last_active_at), last14dMs, last7dMs);

  const sessionsTotal7d = sessionRows.filter((s) => !s.user_id || !adminUserIds.has(s.user_id)).length;
  const completedSessions = sessionRows.filter((s) => s.started_at && s.ended_at && (!s.user_id || !adminUserIds.has(s.user_id)));
  const avgSessionDurationMinutes = completedSessions.length > 0
    ? Math.round(
        completedSessions.reduce((sum, s) => {
          // Utilise last_activity_at (dernier heartbeat réel) plutôt qu'ended_at
          // ended_at = last_activity_at + 30 min (délai d'inactivité), ce qui gonfle la durée
          const endTs = Date.parse(s.last_activity_at ?? s.ended_at!);
          const dur = (endTs - Date.parse(s.started_at!)) / 60_000;
          return sum + (Number.isFinite(dur) && dur > 0 ? dur : 0);
        }, 0) / completedSessions.length,
      )
    : null;

  // GA4
  const gaSignUps7d = (analytics.businessEvents7d.sign_up ?? 0) + (analytics.businessEvents7d.sign_up_anonymous ?? 0);
  const gaSignUps30d = (analytics.businessEvents30d.sign_up ?? 0) + (analytics.businessEvents30d.sign_up_anonymous ?? 0);
  const dashboardPageViews7d = analytics.businessEvents7d.dashboard_page_view ?? 0;
  const dashboardPageViews30d = analytics.businessEvents30d.dashboard_page_view ?? 0;
  const gaLogins7d = (analytics.businessEvents7d.login ?? 0) + (analytics.businessEvents7d.login_anonymous ?? 0);
  const gaLogins30d = (analytics.businessEvents30d.login ?? 0) + (analytics.businessEvents30d.login_anonymous ?? 0);
  const gaCheckouts7d = analytics.businessEvents7d.begin_checkout ?? 0;
  const gaCheckouts30d = analytics.businessEvents30d.begin_checkout ?? 0;
  const gaPurchases7d = analytics.businessEvents7d.purchase ?? 0;
  const gaPurchases30d = analytics.businessEvents30d.purchase ?? 0;
  const gaOnboarding7d = analytics.businessEvents7d.onboarding_complete ?? 0;
  const gaOnboarding30d = analytics.businessEvents30d.onboarding_complete ?? 0;

  // Retention & friction
  const sessionsCompletedPct = sessionsTotal7d > 0
    ? Math.round((completedSessions.length / sessionsTotal7d) * 100)
    : null;

  // Trends
  const trendActive = makeTrend(internalActive7d, internalActivePrev7d);

  // Diagnostics
  const gaMetrics: SourceMetric[] = [
    { label: 'Inscriptions', value7d: gaSignUps7d, value30d: gaSignUps30d, source: 'GA4 sign_up / sign_up_anonymous' },
    { label: 'Connexions', value7d: gaLogins7d, value30d: gaLogins30d, source: 'GA4 login / login_anonymous' },
    { label: 'Checkouts', value7d: gaCheckouts7d, value30d: gaCheckouts30d, source: 'GA4 begin_checkout' },
    { label: 'Purchases', value7d: gaPurchases7d, value30d: gaPurchases30d, source: 'GA4 purchase' },
    { label: 'Onboarding', value7d: gaOnboarding7d, value30d: gaOnboarding30d, source: 'GA4 onboarding_complete' },
    { label: 'Pages dashboard', value7d: dashboardPageViews7d, value30d: dashboardPageViews30d, source: 'GA4 dashboard_page_view' },
  ];

  const volume = (events: UserEventRow[]) => ({
    value7d: countSinceDateValues(events.map((e) => e.created_at), last7dMs),
    value30d: events.length,
  });
  const internalMetrics: SourceMetric[] = [
    { label: 'Utilisateurs actifs', value7d: internalActive7d, value30d: internalActive30d, source: 'profiles.last_active_at hors admins' },
    { label: 'Inscriptions', ...volume(registrationEvents), source: 'user_events.user_registered' },
    { label: 'Checkouts', ...volume(checkoutEvents), source: 'user_events.begin_checkout' },
    { label: 'Copros creees', value7d: countSinceDateValues(filteredCopros.map((row) => row.created_at), last7dMs), value30d: filteredCopros.length, source: 'coproprietes.created_at hors admins' },
    { label: 'Paiements echoues', value7d: paymentFailed7d, value30d: paymentFailed30d, source: 'user_events.payment_failed' },
  ];

  const stripeMetric = (label: string, key: keyof NonNullable<typeof movements30d>, source: string): SourceMetric => ({
    label, value7d: movements7d?.[key] ?? null, value30d: movements30d?.[key] ?? null, source,
  });
  const stripeMetrics: SourceMetric[] = [
    stripeMetric('Essais demarres', 'trials', 'Abonnements Stripe avec essai'),
    stripeMetric('Premiers paiements', 'subscriptions', 'Première facture payée'),
    stripeMetric('Résiliations payants', 'cancellations', 'Abonnements payés puis terminés'),
    stripeMetric('Essais abandonnés', 'trialCancellations', 'Essais terminés sans paiement'),
  ];

  return {
    arr: stats ? stats.mrr * 12 : null,
    mrr: stats?.mrr ?? null,
    activeSubscriptions,
    activeTrials,
    trialConversion,
    churn: stats ? { rate: stats.churnRate, churned: stats.churned, atStart: stats.atStart } : null,
    paymentFailed7d,
    paymentFailed30d,
    subscriptionCancelled7d: movements7d?.cancellations ?? null,
    subscriptionCancelled30d: movements30d?.cancellations ?? null,
    trialCancelled7d: movements7d?.trialCancellations ?? null,
    trialCancelled30d: movements30d?.trialCancellations ?? null,
    internalActive24h,
    internalActive7d,
    internalActive30d,
    internalActiveTotalCount: activeUsersCount,
    sessionsTotal7d,
    avgSessionDurationMinutes,
    gaWebUsers7d: analytics.last7d.activeUsers,
    gaWebUsers30d: analytics.last30d.activeUsers,
    gaWebSessions7d: analytics.last7d.sessions,
    gaWebPageViews7d: analytics.last7d.pageViews,
    dashboardPageViews7d,
    dashboardPageViews30d,
    trendActive,
    sessionsCompletedPct,
    recentFeedEvents: filteredFeedEvents,
    gaMetrics,
    internalMetrics,
    stripeMetrics,
  };
}