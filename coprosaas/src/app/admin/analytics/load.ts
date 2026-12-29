import 'server-only';

import { getGa4AdminAnalytics } from '@/lib/ga4-admin';
import { fetchAdminUsersKpis } from '@/lib/admin-overview';
import { selectAll } from '@/lib/admin-query';
import type { createAdminClient } from '@/lib/supabase/admin';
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
import { buildPeriodReport, PERIOD_EVENT_TYPES, type PeriodDays, type PeriodEvent } from './period';
import { EVENT_SOURCE_COLUMN, excludeInvitedSignups } from './cohort';

type AdminClient = ReturnType<typeof createAdminClient>;

const DAY_MS = 86_400_000;

/** Ensembles utilisés à la fois par les métriques et le rapport par période. */
export async function loadSharedSets(admin: AdminClient) {
  const [admins, paid, copros] = await Promise.all([
    admin.from('admin_users').select('user_id'),
    // All-time : emails ayant eu subscription_created (pour reclassifier les anciens subscription_cancelled)
    selectAll<{ user_email: string | null }>((from, to) => admin.from('user_events')
      .select('user_email')
      .eq('event_type', 'subscription_created')
      .order('id').range(from, to)),
    // All-time : syndic_id de toutes les copropriétés (pour bloqués à l'onboarding exact)
    selectAll<{ syndic_id: string | null }>((from, to) => admin.from('coproprietes')
      .select('syndic_id')
      .not('syndic_id', 'is', null)
      .order('id').range(from, to)),
  ]);
  const adminRows = (admins.data ?? []) as AdminRow[];
  return {
    adminRows,
    adminUserIds: new Set(adminRows.map((row) => row.user_id)),
    paidUserEmails: new Set((paid.data ?? []).map((r) => (r.user_email ?? '').toLowerCase()).filter(Boolean)),
    syndicIdsWithCopro: new Set((copros.data ?? []).map((r) => r.syndic_id).filter(Boolean) as string[]),
    hasError: Boolean(admins.error || paid.error || copros.error),
  };
}

type SharedSets = ReturnType<typeof loadSharedSets>;

/** Totaux de la plateforme, hors données de test des comptes admin. `null` : lecture impossible. */
export async function loadPlatformTotals(admin: AdminClient, sharedPromise: SharedSets) {
  const [shared, users] = await Promise.all([sharedPromise, fetchAdminUsersKpis(admin)]);
  const adminIds = [...shared.adminUserIds];
  const adminCopros = adminIds.length > 0
    ? await admin.from('coproprietes').select('id').in('syndic_id', adminIds)
    : { data: [], error: null };
  const excluded = (adminCopros.data ?? []).map((copro) => copro.id as string);

  const count = (table: string, coproColumn = 'copropriete_id') => {
    const query = admin.from(table).select('id', { count: 'exact', head: true });
    return excluded.length > 0 ? query.not(coproColumn, 'in', `(${excluded.join(',')})`) : query;
  };
  const results = await Promise.all([
    count('coproprietes', 'id'),
    count('lots'),
    count('coproprietaires'),
    count('assemblees_generales'),
    count('appels_de_fonds'),
    count('incidents').in('statut', ['ouvert', 'en_cours']),
  ]);
  const [copros, lots, owners, ags, calls, incidents] = results.map((result) =>
    (result.error || adminCopros.error ? null : result.count ?? 0));

  return {
    copros, lots, owners, ags, calls, incidents,
    users: users.data ? {
      total: users.data.total - adminIds.length,
      verified: users.data.total - users.data.unconfirmed - adminIds.length,
      members: users.data.members,
    } : null,
  };
}

export async function loadPeriodReport(admin: AdminClient, days: PeriodDays, nowMs: number, sharedPromise: SharedSets) {
  // Deux fois la période : la seconde moitié sert de comparaison.
  const sinceIso = new Date(nowMs - 2 * days * DAY_MS).toISOString();
  const [shared, events, copros] = await Promise.all([
    sharedPromise,
    selectAll<PeriodEvent>((from, to) => admin.from('user_events')
      .select(`event_type, created_at, user_email, user_id, ${EVENT_SOURCE_COLUMN}`)
      .in('event_type', PERIOD_EVENT_TYPES)
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false }).order('id').range(from, to)),
    selectAll<CoproActivityRow>((from, to) => admin.from('coproprietes')
      .select('created_at, syndic_id')
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false }).order('id').range(from, to)),
  ]);

  return {
    report: buildPeriodReport({
      events: events.data ?? [],
      copros: copros.data ?? [],
      adminUserIds: shared.adminUserIds,
      paidUserEmails: shared.paidUserEmails,
      syndicIdsWithCopro: shared.syndicIdsWithCopro,
      nowMs,
      days,
    }),
    hasError: Boolean(shared.hasError || events.error || copros.error),
  };
}

export async function loadAnalyticsMetrics(admin: AdminClient, nowMs: number, sharedPromise: SharedSets) {
  const last30dIso = new Date(nowMs - 30 * DAY_MS).toISOString();
  const last14dIso = new Date(nowMs - 14 * DAY_MS).toISOString();
  const last7dIso = new Date(nowMs - 7 * DAY_MS).toISOString();

  const [
    shared,
    analytics,
    { data: recentUserEvents,   error: errUserEvents },
    { data: billingAlertEvents, error: errBillingAlerts },
    { data: recentCopros,       error: errCopros },
    { data: recentProfiles,     error: errProfiles },
    activeUsersCountResult,
    { data: activePlanRows,     error: errPlans },
    { data: activeTrialRows,    error: errTrials },
    { data: sessionRows },
    { data: conversionFeedRows },
    { data: signupFeedRows },
  ] = await Promise.all([
    sharedPromise,
    getGa4AdminAnalytics(),
    // Acquisition events 30j
    selectAll<UserEventRow>((from, to) => admin.from('user_events')
      .select(`event_type, created_at, user_email, user_id, ${EVENT_SOURCE_COLUMN}`)
      .in('event_type', ['user_registered', 'begin_checkout', 'trial_started', 'subscription_created'])
      .gte('created_at', last30dIso)
      .order('created_at', { ascending: false }).order('id').range(from, to)),
    // Billing alerts 30j (payants + essais abandonnés)
    selectAll<UserEventRow>((from, to) => admin.from('user_events')
      .select('event_type, created_at, user_email, user_id')
      .in('event_type', ['payment_failed', 'subscription_cancelled', 'trial_cancelled'])
      .gte('created_at', last30dIso)
      .order('created_at', { ascending: false }).order('id').range(from, to)),
    // Copros créées 30j
    selectAll<CoproActivityRow>((from, to) => admin.from('coproprietes')
      .select('created_at, syndic_id')
      .gte('created_at', last30dIso)
      .order('created_at', { ascending: false }).order('id').range(from, to)),
    // Profils actifs 14j (pour tendances 7j vs 7j prec.) — limite réduite, total 30j via count
    admin.from('profiles')
      .select('id, last_active_at')
      .not('last_active_at', 'is', null)
      .gte('last_active_at', last14dIso)
      .order('last_active_at', { ascending: false })
      .limit(500),
    // Count actifs 30j (source de vérité pour internalActive30d), hors admins
    sharedPromise.then(({ adminUserIds }) => {
      const query = admin.from('profiles')
        .select('id', { count: 'exact', head: true })
        .not('last_active_at', 'is', null)
        .gte('last_active_at', last30dIso);
      return adminUserIds.size > 0 ? query.not('id', 'in', `(${[...adminUserIds].join(',')})`) : query;
    }),
    // Plan actif pour MRR
    selectAll<PlanDistributionRow>((from, to) => admin.from('coproprietes').select('plan_id, syndic_id').eq('plan', 'actif').order('id').range(from, to)),
    // Essais actifs
    selectAll<{ syndic_id: string | null }>((from, to) => admin.from('coproprietes').select('syndic_id').eq('plan', 'essai').order('id').range(from, to)),
    // Sessions 7j
    selectAll<SessionRow>((from, to) => admin.from('user_sessions')
      .select('started_at, ended_at, last_activity_at, user_id')
      .gte('started_at', last7dIso)
      .order('id').range(from, to)),
    // Feed événements clés (conversions + alertes) — séparé des inscriptions
    admin.from('user_events')
      .select('event_type, created_at, user_email, user_id, label, severity')
      .in('event_type', ['subscription_created', 'trial_started', 'payment_failed', 'subscription_cancelled'])
      .order('created_at', { ascending: false })
      .limit(20),
    // Feed inscriptions — séparé pour garantir la présence ; marge pour les invités écartés ensuite
    admin.from('user_events')
      .select(`event_type, created_at, user_email, user_id, label, severity, ${EVENT_SOURCE_COLUMN}`)
      .eq('event_type', 'user_registered')
      .order('created_at', { ascending: false })
      .limit(100),
  ]);

  // Combine les deux feeds (déjà triés desc par created_at, merge stable)
  const combinedFeedRows: RecentFeedEvent[] = [
    ...(conversionFeedRows ?? []),
    ...excludeInvitedSignups((signupFeedRows ?? []) as Array<RecentFeedEvent & { source: string | null }>).slice(0, 15),
  ].sort((a, b) => Date.parse(b.created_at ?? '0') - Date.parse(a.created_at ?? '0'));

  const metrics = buildAdminAnalyticsMetrics({
    analytics,
    recentUserEvents:   (recentUserEvents   ?? []) as UserEventRow[],
    billingAlertEvents: (billingAlertEvents ?? []) as UserEventRow[],
    recentCopros:       (recentCopros       ?? []) as CoproActivityRow[],
    recentProfiles:     (recentProfiles     ?? []) as ProfileActivityRow[],
    adminRows:          shared.adminRows,
    activePlanRows:     (activePlanRows     ?? []) as PlanDistributionRow[],
    sessionRows:        (sessionRows        ?? []) as SessionRow[],
    recentFeedEvents:   combinedFeedRows,
    paidUserEmails:     shared.paidUserEmails,
    activeUsersCount:   activeUsersCountResult.count ?? recentProfiles?.length ?? 0,
    activeTrialRows:    (activeTrialRows    ?? []) as Array<{ syndic_id: string | null }>,
    nowMs,
  });

  return {
    analytics,
    metrics,
    hasError: Boolean(shared.hasError || errUserEvents || errBillingAlerts || errCopros || errProfiles || errPlans
      || errTrials || activeUsersCountResult.error),
  };
}
