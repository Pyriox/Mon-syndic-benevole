import type { CoproAddon } from '@/lib/subscription';

/** Tarifs catalogue, pour l'affichage : le MRR réel vient de Stripe. */
export const ADMIN_MRR_PRICES: Record<string, number> = { essentiel: 30, confort: 45, illimite: 80 };

export type AdminStripeInvoiceLike = {
  id: string;
  amount_paid: number;
  created: number;
  paidAt?: number | null;
  billingReason: string | null;
  customerId: string | null;
  subscriptionId?: string | null;
};

const DAY_S = 86_400;

const parisMonthFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit' });

/** Mois civil français d'un instant (secondes Unix), au format « AAAA-MM ». */
export function parisMonthKey(timestamp: number): string {
  return parisMonthFormat.format(new Date(timestamp * 1000)).slice(0, 7);
}

function shiftMonthKey(key: string, months: number): string {
  const [year, month] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 7);
}

/** Début de la fenêtre de factures : 24 mois civils (les 12 affichés et les 12 précédents). */
export function stripeWindowStart(now: Date): number {
  const [year, month] = shiftMonthKey(parisMonthKey(now.getTime() / 1000), -23).split('-').map(Number);
  return Date.UTC(year, month - 1, 1) / 1000 - 7 * DAY_S;
}

/** Encaissements des 12 derniers mois, comparés à la même durée un an plus tôt. */
export function computeMonthlyCash(invoices: AdminStripeInvoiceLike[], now: Date) {
  const currentKey = parisMonthKey(now.getTime() / 1000);
  const months = Array.from({ length: 12 }, (_, i) => ({ key: shiftMonthKey(currentKey, i - 11), cash: 0, count: 0 }));
  const byKey = new Map(months.map((month) => [month.key, month]));
  const previousKeys = new Set(months.map((month) => shiftMonthKey(month.key, -12)));
  const oneYearAgo = new Date(now);
  oneYearAgo.setUTCFullYear(oneYearAgo.getUTCFullYear() - 1);
  let previous12 = 0;

  for (const invoice of invoices) {
    if (invoice.amount_paid <= 0) continue;
    const timestamp = invoice.paidAt ?? invoice.created;
    const key = parisMonthKey(timestamp);
    const month = byKey.get(key);
    if (month) {
      month.cash += invoice.amount_paid;
      month.count += 1;
    } else if (previousKeys.has(key) && timestamp <= oneYearAgo.getTime() / 1000) {
      previous12 += invoice.amount_paid;
    }
  }

  return { months, total12: months.reduce((sum, month) => sum + month.cash, 0), previous12 };
}

export type AdminPriceItem = {
  unitAmount: number;
  quantity: number;
  interval: 'day' | 'week' | 'month' | 'year';
  intervalCount: number;
};

export type AdminDiscount = {
  percentOff: number | null;
  amountOff: number | null;
  duration: string;
  end: number | null;
};

const PERIODS_PER_MONTH = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };

/** Montant mensuel réellement facturé, en euros. Les montants d'entrée sont en centimes. */
export function computeMonthlyAmount(items: AdminPriceItem[], discounts: AdminDiscount[], nowSeconds: number): number {
  if (items.length === 0) return 0;
  // Une remise « once » ne porte que sur la première facture : elle n'est pas récurrente.
  const active = discounts.filter((discount) => discount.duration !== 'once' && (discount.end == null || discount.end > nowSeconds));
  let amount = items.reduce((sum, item) => sum + item.unitAmount * item.quantity, 0);
  for (const discount of active) {
    if (discount.percentOff) amount *= 1 - discount.percentOff / 100;
    if (discount.amountOff) amount -= discount.amountOff;
  }
  const { interval, intervalCount } = items[0];
  return (Math.max(amount, 0) / 100) * (PERIODS_PER_MONTH[interval] / intervalCount);
}

export type AdminSubscriptionLike = {
  id: string;
  status: string;
  customerId: string | null;
  userId: string | null;
  created: number;
  trialEnd: number | null;
  endedAt: number | null;
  monthlyAmount: number;
};

const SUBSCRIBED_STATUSES = ['active', 'past_due', 'unpaid'];

export const TRIAL_CONVERSION_DAYS = 90;

export type SubscriptionExclusions = { excludedCustomerIds: Set<string>; excludedUserIds: Set<string> };

export type StripeBilling = SubscriptionExclusions & {
  subscriptions: AdminSubscriptionLike[];
  invoices: AdminStripeInvoiceLike[];
};

/** Abonnements qui peuvent encore facturer alors qu'aucune copropriété existante ne s'y rattache. */
export function findOrphanSubscriptions<T extends {
  id: string;
  status: string;
  customerId: string | null;
  coproId: string | null;
  cancelScheduled: boolean;
}>(
  subscriptions: T[],
  copros: Array<{ id: string; stripe_customer_id: string | null; stripe_subscription_id: string | null }>,
): T[] {
  const known = new Set(copros.flatMap((copro) => [copro.id, copro.stripe_customer_id, copro.stripe_subscription_id]));
  return subscriptions.filter((sub) => (
    !['canceled', 'incomplete_expired'].includes(sub.status)
    && !sub.cancelScheduled
    && ![sub.coproId, sub.customerId, sub.id].some((key) => key !== null && known.has(key))
  ));
}

/** Écarte de Stripe les données de test des comptes admin. */
export function adminExclusions(
  adminUserIds: Set<string>,
  copros: Array<{ syndic_id: string | null; stripe_customer_id: string | null }>,
): SubscriptionExclusions {
  return {
    excludedCustomerIds: new Set(copros.flatMap((copro) => (
      copro.syndic_id && adminUserIds.has(copro.syndic_id) && copro.stripe_customer_id ? [copro.stripe_customer_id] : []
    ))),
    excludedUserIds: adminUserIds,
  };
}

function keepSubscriptions(subscriptions: AdminSubscriptionLike[], { excludedCustomerIds, excludedUserIds }: SubscriptionExclusions) {
  return subscriptions.filter((sub) => !['incomplete', 'incomplete_expired'].includes(sub.status)
    && !(sub.customerId && excludedCustomerIds.has(sub.customerId))
    && !(sub.userId && excludedUserIds.has(sub.userId)));
}

/** « Payant » = au moins une facture réellement encaissée ; `firstPaidAt` date la première. */
function withFirstPayment(subscriptions: AdminSubscriptionLike[], invoices: AdminStripeInvoiceLike[], exclusions: SubscriptionExclusions) {
  const firstPaid = new Map<string, number>();
  for (const invoice of invoices) {
    if (invoice.amount_paid <= 0 || !invoice.subscriptionId) continue;
    const paidAt = invoice.paidAt ?? invoice.created;
    if (paidAt < (firstPaid.get(invoice.subscriptionId) ?? Infinity)) firstPaid.set(invoice.subscriptionId, paidAt);
  }
  return keepSubscriptions(subscriptions, exclusions).map((sub) => ({ ...sub, firstPaidAt: firstPaid.get(sub.id) ?? null }));
}

const subscriptionKey = (sub: AdminSubscriptionLike) => sub.customerId ?? sub.id;

/** Mouvements d'abonnement sur l'intervalle [from, to), en secondes Unix. */
export function computeBillingMovements(
  subscriptions: AdminSubscriptionLike[],
  invoices: AdminStripeInvoiceLike[],
  { from, to, ...exclusions }: SubscriptionExclusions & { from: number; to: number },
) {
  const history = withFirstPayment(subscriptions, invoices, exclusions);
  const inRange = (time: number | null) => time != null && time >= from && time < to;
  const ended = history.filter((sub) => sub.status === 'canceled' && inRange(sub.endedAt));

  return {
    trials: history.filter((sub) => sub.trialEnd != null && inRange(sub.created)).length,
    subscriptions: history.filter((sub) => inRange(sub.firstPaidAt)).length,
    cancellations: ended.filter((sub) => sub.firstPaidAt != null).length,
    trialCancellations: ended.filter((sub) => sub.firstPaidAt == null && sub.trialEnd != null).length,
  };
}

/**
 * Essais Stripe terminés sur la fenêtre. Seule une facture réellement payée vaut conversion :
 * le statut « active » précède l'encaissement et un impayé peut durer des semaines.
 */
export function computeTrialConversion(
  subscriptions: AdminSubscriptionLike[],
  invoices: AdminStripeInvoiceLike[],
  { now, windowDays, ...exclusions }: SubscriptionExclusions & { now: Date; windowDays: number },
) {
  const nowSeconds = now.getTime() / 1000;
  const since = nowSeconds - windowDays * DAY_S;
  const trials = withFirstPayment(subscriptions, invoices, exclusions).filter((sub) => sub.trialEnd != null);

  const converted = new Set<string>();
  const pending = new Set<string>();
  const lost = new Set<string>();
  for (const sub of trials) {
    const isOver = sub.trialEnd! <= nowSeconds;
    const outcome = isOver && sub.firstPaidAt != null ? converted
      : sub.status === 'canceled' ? lost
      : isOver ? pending
      : null;
    // Un essai annulé avant son terme est perdu à la date d'annulation, pas à la fin prévue.
    const time = outcome === lost ? (sub.endedAt ?? sub.trialEnd!) : sub.trialEnd!;
    if (outcome && time >= since && time <= nowSeconds) outcome.add(subscriptionKey(sub));
  }
  // Par client : un essai perdu puis une souscription payée compte comme une conversion.
  for (const key of converted) pending.delete(key);
  for (const key of [...converted, ...pending]) lost.delete(key);
  const finished = converted.size + lost.size;

  return {
    converted: converted.size,
    finished,
    rate: finished > 0 ? Math.round((converted.size / finished) * 100) : 0,
    pending: pending.size,
    ongoing: new Set(trials.filter((sub) => sub.status === 'trialing' && sub.trialEnd! > nowSeconds).map(subscriptionKey)).size,
  };
}

/** Indicateurs calculés depuis Stripe : ils survivent à la suppression d'une copropriété. */
export function computeSubscriptionStats(
  subscriptions: AdminSubscriptionLike[],
  invoices: AdminStripeInvoiceLike[],
  { now, ...exclusions }: SubscriptionExclusions & { now: Date },
) {
  const nowSeconds = now.getTime() / 1000;
  const start = nowSeconds - 30 * DAY_S;
  const history = withFirstPayment(subscriptions, invoices, exclusions);

  // Churn 30 jours : clients payants au début de la fenêtre qui n'ont plus d'abonnement aujourd'hui.
  const subscribed = new Set(history.filter((sub) => SUBSCRIBED_STATUSES.includes(sub.status)).map(subscriptionKey));
  const payingAtStart = history.filter((sub) => sub.firstPaidAt != null && sub.firstPaidAt <= start
    && (sub.endedAt == null || sub.endedAt > start));
  const atStart = new Set(payingAtStart.map(subscriptionKey)).size;
  const churned = new Set(payingAtStart
    .filter((sub) => sub.status === 'canceled' && !subscribed.has(subscriptionKey(sub)))
    .map(subscriptionKey)).size;
  const last30d = computeBillingMovements(subscriptions, invoices, { ...exclusions, from: start, to: nowSeconds + 1 });

  return {
    mrr: history.filter((sub) => sub.status === 'active' || sub.status === 'past_due').reduce((sum, sub) => sum + sub.monthlyAmount, 0),
    churned,
    atStart,
    churnRate: atStart > 0 ? Math.round((churned / atStart) * 100) : 0,
    new30d: last30d.subscriptions,
    cancelled30d: last30d.cancellations,
  };
}

export type AdminDashboardCopro = {
  id: string;
  nom: string;
  syndic_id: string | null;
  plan: string | null;
  plan_period_end: string | null;
  plan_cancel_at_period_end: boolean | null;
  stripe_subscription_id: string | null;
  lotsCount: number;
};

export type CoproDeadline = { id: string; nom: string; date: string };

/** Échéances à venir : une résiliation programmée n'est ni un renouvellement ni un essai à convertir. */
export function classifyDeadlines(
  copros: Array<Pick<AdminDashboardCopro, 'id' | 'nom' | 'plan' | 'plan_period_end' | 'plan_cancel_at_period_end'>>,
  now: Date,
  { renewalDays = 14 }: { renewalDays?: number } = {},
) {
  const nowMs = now.getTime();
  const renewals: CoproDeadline[] = [];
  const trials: CoproDeadline[] = [];
  const cancellations: CoproDeadline[] = [];

  for (const copro of copros) {
    const end = copro.plan_period_end ? Date.parse(copro.plan_period_end) : NaN;
    if (!(end >= nowMs)) continue;
    const isTrial = copro.plan == null || copro.plan === 'essai';
    if (!isTrial && copro.plan !== 'actif') continue;
    const entry = { id: copro.id, nom: copro.nom, date: copro.plan_period_end as string };
    if (copro.plan_cancel_at_period_end) cancellations.push(entry);
    else if (isTrial && end <= nowMs + 7 * DAY_S * 1000) trials.push(entry);
    else if (!isTrial && end <= nowMs + renewalDays * DAY_S * 1000) renewals.push(entry);
  }

  const byDate = (a: CoproDeadline, b: CoproDeadline) => a.date.localeCompare(b.date);
  return { renewals: renewals.sort(byDate), trials: trials.sort(byDate), cancellations: cancellations.sort(byDate) };
}

/** Parcours d'activation des comptes (chaque étape est comptée sur les comptes de départ). */
export function computeFunnel(userIds: string[], copros: AdminDashboardCopro[]) {
  const bySyndic = new Map<string, AdminDashboardCopro[]>();
  for (const copro of copros) {
    if (!copro.syndic_id) continue;
    bySyndic.set(copro.syndic_id, [...(bySyndic.get(copro.syndic_id) ?? []), copro]);
  }
  const count = (matches: (copro: AdminDashboardCopro) => boolean) =>
    userIds.filter((id) => bySyndic.get(id)?.some(matches)).length;

  return [
    { label: 'Comptes créés', count: userIds.length },
    { label: 'Copropriété créée', count: count(() => true) },
    { label: 'Au moins un lot ajouté', count: count((copro) => copro.lotsCount > 0) },
    {
      label: 'Abonnement souscrit (essai compris)',
      count: count((copro) => Boolean(copro.stripe_subscription_id) || copro.plan === 'actif' || copro.plan === 'passe_du'),
    },
  ];
}

export function computeSignupTrend(createdAts: string[], now: Date) {
  const nowMs = now.getTime();
  const window = 30 * DAY_S * 1000;
  const ages = createdAts.map((value) => nowMs - Date.parse(value));
  return {
    last30: ages.filter((age) => age < window).length,
    previous30: ages.filter((age) => age >= window && age < 2 * window).length,
  };
}

export function summarizeStripeBilling(invoices: AdminStripeInvoiceLike[], isInPeriod: (timestamp: number) => boolean) {
  // Tout l'historique chargé sert à reconnaître un premier paiement, seule la période est comptée.
  const paidInvoices = invoices
    .filter((invoice) => invoice.amount_paid > 0)
    .sort((a, b) => (a.paidAt ?? a.created) - (b.paidAt ?? b.created));

  const firstPaidInvoiceBySubscription = new Map<string, string>();

  for (const invoice of paidInvoices) {
    const key = invoice.subscriptionId ?? invoice.customerId ?? invoice.id;
    if (!firstPaidInvoiceBySubscription.has(key)) {
      firstPaidInvoiceBySubscription.set(key, invoice.id);
    }
  }

  let renewalCount = 0;
  let renewalCash = 0;
  let newSubscriptionCount = 0;
  let newSubscriptionCash = 0;

  for (const invoice of paidInvoices) {
    if (!isInPeriod(invoice.paidAt ?? invoice.created)) continue;
    const key = invoice.subscriptionId ?? invoice.customerId ?? invoice.id;
    const isFirstPaidInvoice = firstPaidInvoiceBySubscription.get(key) === invoice.id;
    const isNewSubscription = invoice.billingReason === 'subscription_create'
      || (invoice.billingReason === 'subscription_cycle' && isFirstPaidInvoice);
    const isRenewal = invoice.billingReason === 'subscription_cycle' && !isFirstPaidInvoice;

    if (isNewSubscription) {
      newSubscriptionCount += 1;
      newSubscriptionCash += invoice.amount_paid;
    }

    if (isRenewal) {
      renewalCount += 1;
      renewalCash += invoice.amount_paid;
    }
  }

  return {
    renewalCount,
    renewalCash,
    newSubscriptionCount,
    newSubscriptionCash,
  };
}

// Un add-on compte dans le compteur "actif" s'il est actif ou en essai
// (active, past_due, trialing) ou résilié avec une période encore en cours.
function isAddonPaying(addon: Partial<CoproAddon>, nowIso: string): boolean {
  const status = addon.status ?? null;
  // Résilié : accès jusqu'à current_period_end si cancel_at_period_end
  if (status === 'canceled') {
    return Boolean(addon.cancel_at_period_end && addon.current_period_end && addon.current_period_end > nowIso);
  }
  return status === 'active' || status === 'past_due' || status === 'trialing';
}

export function countActiveAddonCopros(
  addons: Array<Partial<CoproAddon> | null | undefined>,
  nowIso: string = new Date().toISOString(),
): number {
  const coproIds = new Set<string>();

  for (const addon of addons) {
    if (!addon || addon.addon_key !== 'charges_speciales' || !addon.copropriete_id) continue;
    if (!isAddonPaying(addon, nowIso)) continue;
    coproIds.add(addon.copropriete_id);
  }

  return coproIds.size;
}
