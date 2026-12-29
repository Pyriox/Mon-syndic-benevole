import { ADMIN_MRR_PRICES, buildEstimatedRevenueMetrics } from '@/lib/admin-dashboard';
import type { Ga4AdminAnalytics } from '@/lib/ga4-admin';
import { cohortConversionRate, excludeAdminEvents, excludeInvitedSignups, identityKeys } from './cohort';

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

export type PlanDistributionRow = {
  plan_id: string | null;
  syndic_id: string | null;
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
  // ── Revenue & Billing
  arrEstimate: number;
  mrrEstimate: number;
  activeSubscriptions: number;
  /** Abonnements actifs dont le plan_id n'a pas de tarif connu : exclus du MRR/ARR plutôt que facturés au tarif Essentiel. */
  unpricedSubscriptions: number;
  activeTrials: number;
  trialToPaidRate30d: number | null;
  paymentFailed7d: number;
  paymentFailed30d: number;
  subscriptionCancelled7d: number;
  subscriptionCancelled30d: number;
  trialCancelled7d: number;
  trialCancelled30d: number;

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
  churnRate30d: number | null;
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
  paidUserEmails,
  nowMs,
}: {
  analytics: Ga4AdminAnalytics;
  recentUserEvents: UserEventRow[];
  billingAlertEvents: UserEventRow[];
  recentCopros: CoproActivityRow[];
  recentProfiles: ProfileActivityRow[];
  adminRows: AdminRow[];
  activeUsersCount: number;
  activePlanRows: PlanDistributionRow[];
  activeTrialRows: Array<{ syndic_id: string | null }>;
  sessionRows: SessionRow[];
  recentFeedEvents: RecentFeedEvent[];
  /** Ensemble de tous les emails ayant eu subscription_created (all-time) — pour reclassifier les anciens subscription_cancelled */
  paidUserEmails: Set<string>;
  nowMs: number;
}): AdminAnalyticsMetrics {
  const last24hMs = nowMs - 24 * 60 * 60 * 1000;
  const last7dMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  const last14dMs = nowMs - 14 * 24 * 60 * 60 * 1000;
  const last30dMs = nowMs - 30 * 24 * 60 * 60 * 1000;
  const adminUserIds = new Set(adminRows.map((row) => row.user_id));

  const filteredUserEvents = excludeInvitedSignups(excludeAdminEvents(recentUserEvents, adminUserIds));
  const filteredBillingAlerts = excludeAdminEvents(billingAlertEvents, adminUserIds);
  const filteredFeedEvents = excludeAdminEvents(recentFeedEvents, adminUserIds);
  const filteredCopros = recentCopros.filter((copro) => !copro.syndic_id || !adminUserIds.has(copro.syndic_id));
  const activeProfiles = recentProfiles.filter((profile) => !adminUserIds.has(profile.id) && !!profile.last_active_at);

  // Revenue (hors comptes admin) — mêmes tarifs que le dashboard et /admin/abonnements.
  // Un plan_id inconnu n'est plus compté au tarif Essentiel : il est isolé dans unpricedSubscriptions.
  const filteredPlanRows = activePlanRows.filter((row) => {
    if (!row.syndic_id) return true;
    return !adminUserIds.has(row.syndic_id);
  });
  const planBreakdown: Record<string, number> = {};
  for (const row of filteredPlanRows) {
    const planId = row.plan_id ?? '';
    planBreakdown[planId] = (planBreakdown[planId] ?? 0) + 1;
  }
  const revenue = buildEstimatedRevenueMetrics(planBreakdown, []);
  const mrrEstimate = revenue.baseMrr;
  const arrEstimate = revenue.baseArr;
  const unpricedSubscriptions = Object.entries(planBreakdown)
    .filter(([planId]) => ADMIN_MRR_PRICES[planId] === undefined)
    .reduce((sum, [, count]) => sum + count, 0);
  const activeSubscriptions = filteredPlanRows.length;
  const activeTrials = activeTrialRows.filter((row) => !row.syndic_id || !adminUserIds.has(row.syndic_id)).length;

  // Alertes billing
  const paymentFailedEvents = filteredBillingAlerts.filter((e) => e.event_type === 'payment_failed');
  // Un event est un churn payant si :
  // - event_type = 'subscription_cancelled' ET l'email est dans paidUserEmails (a déjà payé)
  // - OU event_type = 'trial_cancelled' ET l'email est dans paidUserEmails (rare, mais possible)
  // Sinon c'est un essai abandonné (ancien log mal typé ou nouveau trial_cancelled)
  const cancelledEvents = filteredBillingAlerts.filter((e) => {
    const isPaidEvent = e.event_type === 'subscription_cancelled' || e.event_type === 'trial_cancelled';
    if (!isPaidEvent) return false;
    return paidUserEmails.has((e.user_email ?? '').toLowerCase());
  });
  const trialCancelledEvents = filteredBillingAlerts.filter((e) => {
    const isCancelEvent = e.event_type === 'subscription_cancelled' || e.event_type === 'trial_cancelled';
    if (!isCancelEvent) return false;
    return !paidUserEmails.has((e.user_email ?? '').toLowerCase());
  });
  const paymentFailed7d = countSinceDateValues(paymentFailedEvents.map((e) => e.created_at), last7dMs);
  const paymentFailed30d = paymentFailedEvents.length;
  const subscriptionCancelled7d = countSinceDateValues(cancelledEvents.map((e) => e.created_at), last7dMs);
  const subscriptionCancelled30d = cancelledEvents.length;
  const trialCancelled7d = countSinceDateValues(trialCancelledEvents.map((e) => e.created_at), last7dMs);
  const trialCancelled30d = trialCancelledEvents.length;

  // Acquisition
  const registrationEvents = filteredUserEvents.filter((e) => e.event_type === 'user_registered');
  const checkoutEvents = filteredUserEvents.filter((e) => e.event_type === 'begin_checkout');
  const trialEvents = filteredUserEvents.filter((e) => e.event_type === 'trial_started');
  const subscriptionEvents = filteredUserEvents.filter((e) => e.event_type === 'subscription_created');

  // Stripe (essais et abonnements) : volumes pour les diagnostics et le churn
  const stripeTrials30d = trialEvents.length;
  const stripeTrials7d = countSinceDateValues(trialEvents.map((e) => e.created_at), last7dMs);
  const stripeSubscriptions30d = subscriptionEvents.length;
  const stripeSubscriptions7d = countSinceDateValues(subscriptionEvents.map((e) => e.created_at), last7dMs);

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

  // Funnel : taux par cohorte (un utilisateur n'est compté qu'une fois, résultat borné à 100 %)
  const trialToPaidRate30d = cohortConversionRate(trialEvents, subscriptionEvents, last30dMs);

  // Retention & friction
  // Stock d'abonnements au début de la fenêtre = actifs maintenant − créés sur 30j + résiliés sur 30j.
  // Le numérateur exclut les abonnements créés ET résiliés dans la fenêtre (absents du stock de départ).
  const createdKeys = new Set(subscriptionEvents.flatMap(identityKeys));
  const cancelledFromNewCount = cancelledEvents.filter((e) => identityKeys(e).some((key) => createdKeys.has(key))).length;
  const churnStartStock30d = Math.max(0, activeSubscriptions - stripeSubscriptions30d + subscriptionCancelled30d);
  const churnRate30d = churnStartStock30d > 0
    ? Math.min(100, Math.round(((subscriptionCancelled30d - cancelledFromNewCount) / churnStartStock30d) * 100))
    : null;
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
    { label: 'Résiliations payants', value7d: subscriptionCancelled7d, value30d: subscriptionCancelled30d, source: 'user_events.subscription_cancelled' },
    { label: 'Essais abandonnés', value7d: trialCancelled7d, value30d: trialCancelled30d, source: 'user_events.trial_cancelled' },
  ];

  const stripeMetrics: SourceMetric[] = [
    { label: 'Essais demarres', value7d: stripeTrials7d, value30d: stripeTrials30d, source: 'Webhook Stripe trial_started' },
    { label: 'Abonnements actives', value7d: stripeSubscriptions7d, value30d: stripeSubscriptions30d, source: 'Webhook Stripe subscription_created' },
  ];

  return {
    arrEstimate,
    mrrEstimate,
    activeSubscriptions,
    unpricedSubscriptions,
    activeTrials,
    trialToPaidRate30d,
    paymentFailed7d,
    paymentFailed30d,
    subscriptionCancelled7d,
    subscriptionCancelled30d,
    trialCancelled7d,
    trialCancelled30d,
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
    churnRate30d,
    sessionsCompletedPct,
    recentFeedEvents: filteredFeedEvents,
    gaMetrics,
    internalMetrics,
    stripeMetrics,
  };
}