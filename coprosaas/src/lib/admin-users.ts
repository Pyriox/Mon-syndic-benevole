// Règles communes à la liste, à la fiche et à l'export des comptes.
import type { AdminUserRow, AdminUsersKpis } from '@/lib/admin-overview';

const DAY_MS = 86_400_000;

export const INACTIVE_DAYS = 30;
/** Un compte jamais vérifié est supprimé par le cron `dormant-accounts` passé ce délai. */
export const UNVERIFIED_RETENTION_DAYS = 14;

export const USER_STATUS_FILTERS = ['all', 'suspended', 'deletion', 'unpaid', 'inactive', 'no_copro'] as const;
export type UserStatusFilter = (typeof USER_STATUS_FILTERS)[number];

export type LinkedCopro = { id: string; nom: string; plan: string | null; plan_id: string | null };

export type AccountRow = AdminUserRow & {
  managed: LinkedCopro[];
  memberOnly: LinkedCopro[];
  /** Date de suppression programmée, le cas échéant. */
  pendingDeletion: string | null;
};

/** Date à partir de laquelle un compte non vérifié peut être supprimé. */
export function unverifiedDeletionDate(createdAt: string): string {
  return new Date(Date.parse(createdAt) + UNVERIFIED_RETENTION_DAYS * DAY_MS).toISOString();
}

/**
 * Dernière visite : le signal d'activité prime, la connexion sert de repli.
 * Ni les e-mails envoyés ni la date d'inscription ne sont des visites. `null` : jamais venu.
 */
export function lastVisitAt(lastActiveAt: string | null | undefined, lastSignInAt: string | null | undefined): string | null {
  return lastActiveAt ?? lastSignInAt ?? null;
}

/** Mêmes règles que les badges de la liste : un filtre ne doit pas les contredire. */
export function matchesStatus(account: AccountRow, status: UserStatusFilter, now: Date): boolean {
  if (status === 'suspended') return account.suspended;
  if (status === 'deletion') return account.pendingDeletion !== null;
  if (status === 'unpaid') return account.managed.some((copro) => copro.plan === 'passe_du');
  if (status === 'inactive') {
    const reference = lastVisitAt(account.last_active_at, account.last_sign_in_at) ?? account.created_at;
    return !account.is_admin && Date.parse(reference) < now.getTime() - INACTIVE_DAYS * DAY_MS;
  }
  if (status === 'no_copro') return !account.is_admin && account.managed.length + account.memberOnly.length === 0;
  return true;
}

type BillingSource = {
  subscriptions: Array<{ customerId: string | null; userId: string | null; status: string; monthlyAmount: number }>;
  invoices: Array<{ customerId: string | null; amount_paid: number; created: number; paidAt?: number | null }>;
  unpaid: Array<{ id: string; customerId: string | null; amountDue: number; created: number; url: string | null }>;
};

/** Facturation Stripe d'un compte : clients de ses copropriétés, et ceux créés à son nom. */
export function summarizeAccountBilling(stripe: BillingSource, userId: string, coproCustomerIds: Array<string | null>) {
  const customerIds = new Set([
    ...coproCustomerIds,
    ...stripe.subscriptions.filter((sub) => sub.userId === userId).map((sub) => sub.customerId),
  ].filter((id): id is string => Boolean(id)));
  const mine = <T extends { customerId: string | null }>(rows: T[]) => rows.filter((row) => row.customerId && customerIds.has(row.customerId));
  const paid = mine(stripe.invoices).filter((invoice) => invoice.amount_paid > 0);

  return {
    customerIds: [...customerIds],
    mrr: mine(stripe.subscriptions)
      .filter((sub) => sub.status === 'active' || sub.status === 'past_due')
      .reduce((sum, sub) => sum + sub.monthlyAmount, 0),
    paidTotal: paid.reduce((sum, invoice) => sum + invoice.amount_paid, 0),
    lastPaidAt: paid.length > 0 ? Math.max(...paid.map((invoice) => invoice.paidAt ?? invoice.created)) : null,
    unpaid: mine(stripe.unpaid),
  };
}

/** Retire les comptes admin des compteurs calculés en base : ils portent sur les clients. */
export function excludeAdminsFromKpis(
  kpis: AdminUsersKpis,
  admins: Array<Pick<AdminUserRow, 'meta_role' | 'email_confirmed_at' | 'created_at'>>,
  now: Date,
): AdminUsersKpis {
  const members = admins.filter((user) => user.meta_role === 'copropriétaire');
  const syndics = admins.filter((user) => user.meta_role !== 'copropriétaire');
  const verified = (users: typeof admins) => users.filter((user) => user.email_confirmed_at).length;
  const createdWithin = (days: number) => admins.filter((user) => Date.parse(user.created_at) >= now.getTime() - days * DAY_MS).length;

  return {
    ...kpis,
    total: kpis.total - admins.length,
    syndics: kpis.syndics - syndics.length,
    members: kpis.members - members.length,
    syndics_verified: kpis.syndics_verified - verified(syndics),
    members_verified: kpis.members_verified - verified(members),
    unconfirmed: kpis.unconfirmed - (admins.length - verified(admins)),
    new_7d: kpis.new_7d - createdWithin(7),
    new_30d: kpis.new_30d - createdWithin(30),
  };
}

/** Sépare les copropriétés gérées de celles où le compte n'est que copropriétaire. */
export function splitLinkedCopros<T extends { id: string }>(managed: T[], memberOf: T[]) {
  const seen = new Set(managed.map((copro) => copro.id));
  const memberOnly: T[] = [];
  for (const copro of memberOf) {
    if (seen.has(copro.id)) continue;
    seen.add(copro.id);
    memberOnly.push(copro);
  }
  return { managed, memberOnly };
}
