import 'server-only';

import { countEmailIncidents } from '@/lib/admin-alerts';
import { listAllAdminAuthUsers, type AdminAuthUser } from '@/lib/admin-auth-users';
import {
  classifyDeadlines, computeFunnel, computeMonthlyCash, computeSignupTrend, computeSubscriptionStats, computeTrialConversion,
  countActiveAddonCopros, parisMonthKey, stripeWindowStart, summarizeStripeBilling,
  type AdminDashboardCopro, type CoproDeadline,
} from '@/lib/admin-dashboard';
import { fetchAdminUsersKpis } from '@/lib/admin-overview';
import { selectAll } from '@/lib/admin-query';
import { getCachedDashboardStripe } from '@/lib/admin-stripe-cache';
import { getSupportAttentionSummary } from '@/lib/admin-support';
import { orphanDeletionDate } from '@/lib/orphan-retention';
import { getPendingDeletion } from '@/lib/pending-deletion';
import type { createAdminClient } from '@/lib/supabase/admin';

type AdminClient = ReturnType<typeof createAdminClient>;

export type FunnelPeriod = '30' | '90' | 'tout';

export function parseFunnelPeriod(value: string | undefined): FunnelPeriod {
  return value === '30' || value === 'tout' ? value : '90';
}

export type UnpaidInvoice = {
  id: string;
  amountDue: number;
  created: number;
  url: string | null;
  coproId: string | null;
  coproName: string | null;
};

/** `null` = source en échec : la vue affiche « — », jamais un faux zéro. */
export type DashboardData = {
  unavailable: string[];
  stripeFetchedAt: string | null;
  kpis: {
    mrr: number | null;
    subscribers: { count: number; breakdown: Record<string, number>; trials: number; addons: number | null } | null;
    cash: { total12: number; previous12: number } | null;
    signups: { last30: number; previous30: number } | null;
    subscriptionRate: { rate: number; subscribed: number; copros: number } | null;
    churn: { rate: number; churned: number; everPaid: number } | null;
    trialConversion: { rate: number; converted: number; finished: number; pending: number; ongoing: number; windowDays: number } | null;
  };
  todo: {
    support: number | null;
    unpaidInvoices: UnpaidInvoice[] | null;
    /** Repli sur la base quand Stripe ne répond pas. */
    unpaidCopros: number | null;
    trials: CoproDeadline[] | null;
    emailIncidents: number | null;
    renewals: CoproDeadline[] | null;
    unconfirmed: Array<{ id: string; email: string | null }> | null;
    invitations: { count: number; rows: Array<{ id: string; email: string }> } | null;
  };
  watch: {
    inactive30d: number | null;
    cancellations: CoproDeadline[] | null;
    orphans: { count: number; nextDeletion: string | null; awaitingNotice: number } | null;
    pendingDeletions: Array<{ id: string; email: string | null; scheduledFor: string }> | null;
    newSubscriptions30d: number | null;
    cancelled30d: number | null;
  };
  funnel: Array<{ label: string; count: number }> | null;
  chart: { months: Array<{ key: string; cash: number; count: number }>; renewalCount: number; renewalCash: number } | null;
  recentSignups: Array<{ id: string; email: string | null; createdAt: string; isMember: boolean }> | null;
};

type CoproRow = Omit<AdminDashboardCopro, 'lotsCount'> & {
  plan_id: string | null;
  stripe_customer_id: string | null;
  orphan_notified_at: string | null;
  orphan_reminded_at: string | null;
  lots: Array<{ count: number }> | null;
};

type AddonRow = {
  copropriete_id: string;
  addon_key: string;
  status: string;
  current_period_end: string | null;
  cancel_at_period_end: boolean | null;
};

const DAY_MS = 86_400_000;
const TRIAL_CONVERSION_DAYS = 90;
// Au-delà, le plan protège la copropriété de la suppression automatique.
const PROTECTED_PLANS = ['actif', 'passe_du'];

function orphanSummary(orphans: CoproRow[]) {
  const deletable = orphans.filter((copro) => !PROTECTED_PLANS.includes(copro.plan ?? ''));
  const dates = deletable.flatMap((copro) => (copro.orphan_notified_at
    ? [orphanDeletionDate(
      new Date(copro.orphan_notified_at),
      copro.orphan_reminded_at ? new Date(copro.orphan_reminded_at) : null,
    ).toISOString()]
    : []));
  return {
    count: orphans.length,
    nextDeletion: dates.sort()[0] ?? null,
    awaitingNotice: deletable.filter((copro) => !copro.orphan_notified_at).length,
  };
}

async function loadAuthUsers(admin: AdminClient): Promise<AdminAuthUser[] | null> {
  try {
    return (await listAllAdminAuthUsers(admin, 1000)).users;
  } catch (error) {
    console.error('[admin-dashboard] Lecture des comptes impossible :', error);
    return null;
  }
}

async function loadStripe(now: Date) {
  try {
    return await getCachedDashboardStripe(stripeWindowStart(now));
  } catch (error) {
    console.error('[admin-dashboard] Stripe indisponible :', error);
    return null;
  }
}

export async function loadAdminDashboard(
  admin: AdminClient,
  { now, period }: { now: Date; period: FunnelPeriod },
): Promise<DashboardData> {
  const [coprosResult, adminsResult, users, kpisResult, invitationsResult, addonsResult, support, emails, stripe] = await Promise.all([
    selectAll<CoproRow>((from, to) => admin.from('coproprietes')
      .select('id, nom, syndic_id, plan, plan_id, plan_period_end, plan_cancel_at_period_end, stripe_customer_id, stripe_subscription_id, orphan_notified_at, orphan_reminded_at, lots(count)')
      .order('id').range(from, to)),
    admin.from('admin_users').select('user_id'),
    loadAuthUsers(admin),
    fetchAdminUsersKpis(admin),
    admin.from('invitations').select('id, email', { count: 'exact' })
      .eq('statut', 'en_attente').lt('expires_at', now.toISOString()).order('created_at', { ascending: false }).limit(5),
    selectAll<AddonRow>((from, to) => admin.from('copro_addons')
      .select('copropriete_id, addon_key, status, current_period_end, cancel_at_period_end')
      .eq('addon_key', 'charges_speciales')
      .order('copropriete_id').range(from, to)),
    getSupportAttentionSummary(admin),
    countEmailIncidents(admin, now),
    loadStripe(now),
  ]);

  // Sans la liste des admins, impossible d'exclure leurs données de test : rien n'est calculé dessus.
  const adminIds = adminsResult.error ? null : new Set((adminsResult.data ?? []).map((row) => row.user_id as string));
  const isAdminCopro = (copro: CoproRow) => Boolean(copro.syndic_id && adminIds?.has(copro.syndic_id));
  const copros = adminIds && !coprosResult.error
    ? coprosResult.data.filter((copro) => !isAdminCopro(copro)).map((copro) => ({ ...copro, lotsCount: copro.lots?.[0]?.count ?? 0 }))
    : null;
  const accounts = adminIds && users ? users.filter((user) => !adminIds.has(user.id)) : null;

  const deadlines = copros ? classifyDeadlines(copros, now) : null;

  // Copropriétés sans syndic exclues : personne ne peut les abonner.
  const withSyndic = copros?.filter((copro) => copro.syndic_id) ?? null;
  const subscribers = copros?.filter((copro) => copro.plan === 'actif') ?? null;
  const subscribedWithSyndic = withSyndic?.filter((copro) => copro.plan === 'actif').length ?? 0;
  const breakdown: Record<string, number> = { essentiel: 0, confort: 0, illimite: 0 };
  for (const copro of subscribers ?? []) {
    if (copro.plan_id) breakdown[copro.plan_id] = (breakdown[copro.plan_id] ?? 0) + 1;
  }
  const coproIds = new Set(copros?.map((copro) => copro.id));

  const stripeExclusions = stripe && adminIds && !coprosResult.error
    ? {
      excludedCustomerIds: new Set(coprosResult.data.filter(isAdminCopro).flatMap((copro) => (copro.stripe_customer_id ? [copro.stripe_customer_id] : []))),
      excludedUserIds: adminIds,
    }
    : null;
  const stripeStats = stripe && stripeExclusions ? computeSubscriptionStats(stripe.subscriptions, { ...stripeExclusions, now }) : null;
  const trialConversion = stripe && stripeExclusions
    ? computeTrialConversion(stripe.subscriptions, stripe.invoices, { ...stripeExclusions, now, windowDays: TRIAL_CONVERSION_DAYS })
    : null;
  const cash = stripe ? computeMonthlyCash(stripe.invoices, now) : null;
  const monthKeys = new Set(cash?.months.map((month) => month.key));
  const billing = stripe ? summarizeStripeBilling(stripe.invoices, (timestamp) => monthKeys.has(parisMonthKey(timestamp))) : null;

  const coproByCustomer = new Map((coprosResult.data ?? []).flatMap((copro) => (copro.stripe_customer_id ? [[copro.stripe_customer_id, copro] as const] : [])));

  const isMember = (user: AdminAuthUser) => user.user_metadata?.role === 'copropriétaire';
  const periodStart = period === 'tout' ? 0 : now.getTime() - Number(period) * DAY_MS;

  const unavailable = [
    copros ? null : 'copropriétés',
    accounts ? null : 'comptes',
    stripe ? null : 'Stripe',
    kpisResult.error ? 'activité des comptes' : null,
    support.error ? 'support' : null,
    emails.error ? 'incidents e-mail' : null,
    invitationsResult.error ? 'invitations' : null,
    addonsResult.error ? 'options' : null,
  ].filter(Boolean) as string[];

  return {
    unavailable,
    stripeFetchedAt: stripe?.fetchedAt ?? null,
    kpis: {
      mrr: stripeStats?.mrr ?? null,
      subscribers: copros && subscribers ? {
        count: subscribers.length,
        breakdown,
        trials: copros.filter((copro) => copro.plan === 'essai').length,
        addons: addonsResult.error ? null : countActiveAddonCopros(addonsResult.data.filter((addon) => coproIds.has(addon.copropriete_id))),
      } : null,
      cash: cash ? { total12: cash.total12, previous12: cash.previous12 } : null,
      signups: accounts ? computeSignupTrend(accounts.map((user) => user.created_at), now) : null,
      subscriptionRate: withSyndic ? {
        rate: withSyndic.length > 0 ? Math.round((subscribedWithSyndic / withSyndic.length) * 100) : 0,
        subscribed: subscribedWithSyndic,
        copros: withSyndic.length,
      } : null,
      churn: stripeStats ? { rate: stripeStats.churnRate, churned: stripeStats.churned, everPaid: stripeStats.everPaid } : null,
      trialConversion: trialConversion ? { ...trialConversion, windowDays: TRIAL_CONVERSION_DAYS } : null,
    },
    todo: {
      support: support.error ? null : support.pendingCount,
      unpaidInvoices: stripe ? stripe.unpaid.map((invoice) => {
        const copro = invoice.customerId ? coproByCustomer.get(invoice.customerId) : undefined;
        return { ...invoice, coproId: copro?.id ?? null, coproName: copro?.nom ?? null };
      }) : null,
      unpaidCopros: copros ? copros.filter((copro) => copro.plan === 'passe_du').length : null,
      trials: deadlines?.trials ?? null,
      emailIncidents: emails.error ? null : emails.count,
      renewals: deadlines?.renewals ?? null,
      unconfirmed: accounts
        ? accounts
          .filter((user) => !user.email_confirmed_at && Date.parse(user.created_at) < now.getTime() - 7 * DAY_MS)
          .sort((a, b) => a.created_at.localeCompare(b.created_at))
          .map((user) => ({ id: user.id, email: user.email ?? null }))
        : null,
      invitations: invitationsResult.error ? null : {
        count: invitationsResult.count ?? 0,
        rows: (invitationsResult.data ?? []) as Array<{ id: string; email: string }>,
      },
    },
    watch: {
      inactive30d: kpisResult.data?.inactive_30d ?? null,
      cancellations: deadlines?.cancellations ?? null,
      orphans: copros ? orphanSummary(copros.filter((copro) => !copro.syndic_id)) : null,
      pendingDeletions: accounts
        ? accounts
          .flatMap((user) => {
            const pending = getPendingDeletion(user.app_metadata);
            return pending ? [{ id: user.id, email: user.email ?? null, scheduledFor: pending.scheduled_for }] : [];
          })
          .sort((a, b) => a.scheduledFor.localeCompare(b.scheduledFor))
        : null,
      newSubscriptions30d: stripeStats?.new30d ?? null,
      cancelled30d: stripeStats?.cancelled30d ?? null,
    },
    funnel: accounts && copros
      ? computeFunnel(
        accounts.filter((user) => !isMember(user) && Date.parse(user.created_at) >= periodStart).map((user) => user.id),
        copros,
      )
      : null,
    chart: cash && billing ? { months: cash.months, renewalCount: billing.renewalCount, renewalCash: billing.renewalCash } : null,
    recentSignups: accounts
      ? accounts
        .filter((user) => Date.parse(user.created_at) >= now.getTime() - 7 * DAY_MS)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, 8)
        .map((user) => ({ id: user.id, email: user.email ?? null, createdAt: user.created_at, isMember: isMember(user) }))
      : null,
  };
}
