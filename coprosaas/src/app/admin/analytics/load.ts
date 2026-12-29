import 'server-only';

import { adminExclusions, type StripeBilling } from '@/lib/admin-dashboard';
import { fetchAdminUsersKpis } from '@/lib/admin-overview';
import { selectAll } from '@/lib/admin-query';
import { loadDashboardStripe } from '@/lib/admin-stripe-cache';
import type { createAdminClient } from '@/lib/supabase/admin';
import { buildPeriodReport, PERIOD_EVENT_TYPES, type PeriodCopro, type PeriodDays, type PeriodEvent } from './period';
import { EVENT_SOURCE_COLUMN, excludeAdminEvents, type IdentifiedEvent } from './cohort';
import { buildUsageReport, type UsageSession } from './usage';

type AdminClient = ReturnType<typeof createAdminClient>;

const DAY_MS = 86_400_000;

export type FeedEvent = IdentifiedEvent & { event_type: string; label: string | null };

/** Ensembles utilisés à la fois par les métriques et le rapport par période. */
export async function loadSharedSets(admin: AdminClient) {
  const [admins, copros, stripe] = await Promise.all([
    admin.from('admin_users').select('user_id'),
    // All-time : syndic_id de toutes les copropriétés (pour bloqués à l'onboarding exact)
    selectAll<{ syndic_id: string | null; stripe_customer_id: string | null }>((from, to) => admin.from('coproprietes')
      .select('syndic_id, stripe_customer_id')
      .not('syndic_id', 'is', null)
      .order('id').range(from, to)),
    loadDashboardStripe(),
  ]);
  const adminUserIds = new Set((admins.data ?? []).map((row) => row.user_id as string));
  // Sans la liste des admins ou des copropriétés, leurs données de test ne peuvent pas être écartées.
  const billing: StripeBilling | null = stripe && !admins.error && !copros.error
    ? { subscriptions: stripe.subscriptions, invoices: stripe.invoices, ...adminExclusions(adminUserIds, copros.data) }
    : null;
  return {
    adminUserIds,
    syndicIdsWithCopro: new Set((copros.data ?? []).map((r) => r.syndic_id).filter(Boolean) as string[]),
    billing,
    hasError: Boolean(admins.error || copros.error),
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
    selectAll<PeriodCopro>((from, to) => admin.from('coproprietes')
      .select('created_at, syndic_id')
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false }).order('id').range(from, to)),
  ]);

  return {
    report: buildPeriodReport({
      events: events.data ?? [],
      copros: copros.data ?? [],
      adminUserIds: shared.adminUserIds,
      billing: shared.billing,
      syndicIdsWithCopro: shared.syndicIdsWithCopro,
      nowMs,
      days,
    }),
    hasError: Boolean(shared.hasError || events.error || copros.error),
  };
}

const FEED_EVENT_TYPES = ['subscription_created', 'trial_started', 'trial_cancelled', 'payment_failed', 'subscription_cancelled'];

/** Activité des comptes sur la période, et derniers événements de facturation. */
export async function loadUsageReport(admin: AdminClient, days: PeriodDays, nowMs: number, sharedPromise: SharedSets) {
  const sinceIso = new Date(nowMs - 2 * days * DAY_MS).toISOString();
  const [shared, sessions, feed] = await Promise.all([
    sharedPromise,
    selectAll<UsageSession>((from, to) => admin.from('user_sessions')
      .select('started_at, last_activity_at, user_id')
      .gte('started_at', sinceIso)
      .order('id').range(from, to)),
    admin.from('user_events')
      .select('event_type, created_at, user_email, user_id, label')
      .in('event_type', FEED_EVENT_TYPES)
      .order('created_at', { ascending: false })
      .limit(20),
  ]);

  return {
    usage: sessions.error ? null : buildUsageReport({ sessions: sessions.data, adminUserIds: shared.adminUserIds, nowMs, days }),
    events: excludeAdminEvents((feed.data ?? []) as FeedEvent[], shared.adminUserIds),
    hasError: Boolean(shared.hasError || sessions.error || feed.error),
  };
}
