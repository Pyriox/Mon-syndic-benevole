import { hasAddonAccess, type CoproAddon } from '@/lib/subscription';

export const ADMIN_MRR_PRICES: Record<string, number> = { essentiel: 30, confort: 45, illimite: 80 };
export const ADMIN_ARR_PRICES: Record<string, number> = { essentiel: 360, confort: 540, illimite: 960 };
export const ADMIN_ADDON_MRR_PRICES: Record<string, number> = { charges_speciales: 8.25 };
export const ADMIN_ADDON_ARR_PRICES: Record<string, number> = { charges_speciales: 99 };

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

type SubscriptionExclusions = { excludedCustomerIds: Set<string>; excludedUserIds: Set<string> };

function keepSubscriptions(subscriptions: AdminSubscriptionLike[], { excludedCustomerIds, excludedUserIds }: SubscriptionExclusions) {
  return subscriptions.filter((sub) => !['incomplete', 'incomplete_expired'].includes(sub.status)
    && !(sub.customerId && excludedCustomerIds.has(sub.customerId))
    && !(sub.userId && excludedUserIds.has(sub.userId)));
}

// Un abandon pendant l'essai n'est pas une résiliation : rien n'a été souscrit.
const endedAfterPayingTrial = (sub: AdminSubscriptionLike) => sub.status === 'canceled'
  && (sub.trialEnd == null || (sub.endedAt ?? 0) > sub.trialEnd + DAY_S);

const subscriptionKey = (sub: AdminSubscriptionLike) => sub.customerId ?? sub.id;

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
  const trials = keepSubscriptions(subscriptions, exclusions).filter((sub) => sub.trialEnd != null);
  const paid = new Set(invoices.filter((invoice) => invoice.amount_paid > 0).map((invoice) => invoice.subscriptionId));

  const converted = new Set<string>();
  const pending = new Set<string>();
  const lost = new Set<string>();
  for (const sub of trials) {
    const isOver = sub.trialEnd! <= nowSeconds;
    const outcome = isOver && paid.has(sub.id) ? converted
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
  { now, ...exclusions }: SubscriptionExclusions & { now: Date },
) {
  const since30 = now.getTime() / 1000 - 30 * DAY_S;
  const kept = keepSubscriptions(subscriptions, exclusions);
  const endedAfterPaying = kept.filter(endedAfterPayingTrial);

  const key = subscriptionKey;
  const subscribed = new Set(kept.filter((sub) => SUBSCRIBED_STATUSES.includes(sub.status)).map(key));
  const ended = new Set(endedAfterPaying.map(key));
  const churned = [...ended].filter((customer) => !subscribed.has(customer)).length;
  const everPaid = subscribed.size + churned;

  return {
    mrr: kept.filter((sub) => sub.status === 'active' || sub.status === 'past_due').reduce((sum, sub) => sum + sub.monthlyAmount, 0),
    churned,
    everPaid,
    churnRate: everPaid > 0 ? Math.round((churned / everPaid) * 100) : 0,
    new30d: kept.filter((sub) => sub.created >= since30).length,
    cancelled30d: endedAfterPaying.filter((sub) => (sub.endedAt ?? 0) >= since30).length,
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
export function classifyDeadlines(copros: AdminDashboardCopro[], now: Date) {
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
    else if (!isTrial && end <= nowMs + 14 * DAY_S * 1000) renewals.push(entry);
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

// Un add-on compte dans l'ARR / le compteur "actif" s'il est actif ou en essai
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

export function buildEstimatedRevenueMetrics(
  planBreakdown: Record<string, number>,
  addons: Array<Partial<CoproAddon> | null | undefined>,
  nowIso: string = new Date().toISOString(),
) {
  const baseMrr = Object.entries(planBreakdown).reduce((sum, [planId, count]) => sum + (ADMIN_MRR_PRICES[planId] ?? 0) * count, 0);
  const baseArr = Object.entries(planBreakdown).reduce((sum, [planId, count]) => sum + (ADMIN_ARR_PRICES[planId] ?? 0) * count, 0);

  const addonCounts: Record<string, number> = {};
  const seenAddonKeys = new Set<string>();

  for (const addon of addons) {
    if (!addon?.addon_key || !addon.copropriete_id) continue;
    if (!isAddonPaying(addon, nowIso)) continue;

    const dedupeKey = `${addon.copropriete_id}:${addon.addon_key}`;
    if (seenAddonKeys.has(dedupeKey)) continue;
    seenAddonKeys.add(dedupeKey);

    addonCounts[addon.addon_key] = (addonCounts[addon.addon_key] ?? 0) + 1;
  }

  const addonMrr = Object.entries(addonCounts).reduce((sum, [addonKey, count]) => sum + (ADMIN_ADDON_MRR_PRICES[addonKey] ?? 0) * count, 0);
  const addonArr = Object.entries(addonCounts).reduce((sum, [addonKey, count]) => sum + (ADMIN_ADDON_ARR_PRICES[addonKey] ?? 0) * count, 0);

  return {
    baseMrr,
    baseArr,
    addonMrr,
    addonArr,
    totalMrr: baseMrr + addonMrr,
    totalArr: baseArr + addonArr,
    addonCounts,
  };
}
