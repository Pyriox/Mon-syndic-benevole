// Acquisition et rétention sur une période choisie, comparée à la période précédente.
import { computeBillingMovements, computeTrialConversion, type StripeBilling } from '@/lib/admin-dashboard';
import { cohortConversionRate, excludeAdminEvents, excludeInvitedSignups, type IdentifiedEvent } from './cohort';

export const PERIOD_OPTIONS = [7, 30, 90] as const;
export type PeriodDays = (typeof PERIOD_OPTIONS)[number];

// Essais, abonnements et résiliations viennent de Stripe, pas du journal.
export const PERIOD_EVENT_TYPES = ['user_registered', 'begin_checkout', 'payment_failed'];

export type PeriodEvent = IdentifiedEvent & { event_type: string; source?: string | null };
export type PeriodCopro = { created_at: string | null; syndic_id: string | null };

export const PERIOD_METRICS = [
  { key: 'registrations', label: 'Inscriptions' },
  { key: 'onboarding', label: 'Copros créées' },
  { key: 'checkouts', label: 'Checkouts' },
  { key: 'trials', label: 'Essais démarrés' },
  { key: 'subscriptions', label: 'Premiers paiements' },
  { key: 'cancellations', label: 'Résiliations payants' },
  { key: 'trialCancellations', label: 'Essais abandonnés' },
  { key: 'paymentFailures', label: 'Paiements échoués' },
] as const;

/** `null` : indicateur Stripe indisponible. */
export type PeriodCounts = Record<(typeof PERIOD_METRICS)[number]['key'], number | null>;

export type PeriodReport = {
  days: PeriodDays;
  current: PeriodCounts;
  previous: PeriodCounts;
  last24h: PeriodCounts;
  /** Inscrits de la période sans aucune copropriété créée. */
  blockedAtOnboarding: number;
  conversion: {
    signupToOnboarding: number | null;
    onboardingToTrial: number | null;
    /** Essais terminés pendant la période qui ont été payés. */
    trialToPaid: number | null;
  };
};

const DAY_MS = 86_400_000;

export function parsePeriod(value: string | string[] | null | undefined): PeriodDays {
  const days = Number(value);
  return PERIOD_OPTIONS.find((option) => option === days) ?? 7;
}

export function buildPeriodReport({
  events, copros, adminUserIds, billing, syndicIdsWithCopro, nowMs, days,
}: {
  /** Événements des 2 × `days` derniers jours. */
  events: PeriodEvent[];
  copros: PeriodCopro[];
  adminUserIds: ReadonlySet<string>;
  billing: StripeBilling | null;
  syndicIdsWithCopro: ReadonlySet<string>;
  nowMs: number;
  days: PeriodDays;
}): PeriodReport {
  const currentStart = nowMs - days * DAY_MS;
  const previousStart = nowMs - 2 * days * DAY_MS;
  const clientEvents = excludeInvitedSignups(excludeAdminEvents(events, adminUserIds));
  const clientCopros = copros.filter((copro) => !copro.syndic_id || !adminUserIds.has(copro.syndic_id));
  const time = (value: string | null) => (value ? Date.parse(value) : Number.NaN);

  const count = (from: number, to: number): PeriodCounts => {
    const inRange = (value: string | null) => time(value) >= from && time(value) < to;
    const scoped = clientEvents.filter((event) => inRange(event.created_at));
    const ofType = (type: string) => scoped.filter((event) => event.event_type === type).length;
    const movements = billing
      ? computeBillingMovements(billing.subscriptions, billing.invoices, { ...billing, from: from / 1000, to: to / 1000 })
      : null;
    return {
      registrations: ofType('user_registered'),
      onboarding: clientCopros.filter((copro) => inRange(copro.created_at)).length,
      checkouts: ofType('begin_checkout'),
      trials: movements?.trials ?? null,
      subscriptions: movements?.subscriptions ?? null,
      cancellations: movements?.cancellations ?? null,
      trialCancellations: movements?.trialCancellations ?? null,
      paymentFailures: ofType('payment_failed'),
    };
  };

  const end = nowMs + 1000;
  const newUserIds = [...new Set(
    clientEvents
      .filter((event) => event.event_type === 'user_registered' && time(event.created_at) >= currentStart)
      .flatMap((event) => (event.user_id ? [event.user_id] : [])),
  )];
  const onboarded = newUserIds.filter((id) => syndicIdsWithCopro.has(id)).length;
  const trialStarts = billing?.subscriptions
    .filter((sub) => sub.trialEnd != null)
    .map((sub) => ({ created_at: new Date(sub.created * 1000).toISOString(), user_id: sub.userId, user_email: null }));
  const trialConversion = billing
    ? computeTrialConversion(billing.subscriptions, billing.invoices, { ...billing, now: new Date(nowMs), windowDays: days })
    : null;

  return {
    days,
    current: count(currentStart, end),
    previous: count(previousStart, currentStart),
    last24h: count(nowMs - DAY_MS, end),
    blockedAtOnboarding: newUserIds.length - onboarded,
    conversion: {
      signupToOnboarding: newUserIds.length > 0 ? Math.round((onboarded / newUserIds.length) * 100) : null,
      onboardingToTrial: trialStarts
        ? cohortConversionRate(
          clientCopros.map((copro) => ({ created_at: copro.created_at, user_id: copro.syndic_id, user_email: null })),
          trialStarts,
          currentStart,
        )
        : null,
      trialToPaid: trialConversion && trialConversion.finished > 0 ? trialConversion.rate : null,
    },
  };
}

/** Variation en %, `null` si une valeur manque ou si la période précédente est vide. */
export function periodVariation(current: number | null, previous: number | null): number | null {
  return current != null && previous != null && previous > 0 ? Math.round(((current - previous) / previous) * 100) : null;
}
