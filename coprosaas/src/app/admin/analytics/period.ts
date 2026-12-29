// Acquisition et rétention sur une période choisie, comparée à la période précédente.
import { cohortConversionRate, excludeAdminEvents, excludeInvitedSignups, type IdentifiedEvent } from './cohort';

export const PERIOD_OPTIONS = [7, 30, 90] as const;
export type PeriodDays = (typeof PERIOD_OPTIONS)[number];

export const PERIOD_EVENT_TYPES = [
  'user_registered', 'begin_checkout', 'trial_started', 'subscription_created',
  'payment_failed', 'subscription_cancelled', 'trial_cancelled',
];

export type PeriodEvent = IdentifiedEvent & { event_type: string; source?: string | null };
export type PeriodCopro = { created_at: string | null; syndic_id: string | null };

export const PERIOD_METRICS = [
  { key: 'registrations', label: 'Inscriptions' },
  { key: 'onboarding', label: 'Copros créées' },
  { key: 'checkouts', label: 'Checkouts' },
  { key: 'trials', label: 'Essais démarrés' },
  { key: 'subscriptions', label: 'Abonnements activés' },
  { key: 'cancellations', label: 'Résiliations payants' },
  { key: 'trialCancellations', label: 'Essais abandonnés' },
  { key: 'paymentFailures', label: 'Paiements échoués' },
] as const;

export type PeriodCounts = Record<(typeof PERIOD_METRICS)[number]['key'], number>;

export type PeriodReport = {
  days: PeriodDays;
  current: PeriodCounts;
  previous: PeriodCounts;
  last24h: PeriodCounts;
  /** Inscrits de la période sans aucune copropriété créée. */
  blockedAtOnboarding: number;
  /** Taux par cohorte entrée pendant la période, en %. */
  conversion: {
    signupToOnboarding: number | null;
    onboardingToTrial: number | null;
    trialToPaid: number | null;
  };
};

const DAY_MS = 86_400_000;

export function parsePeriod(value: string | string[] | null | undefined): PeriodDays {
  const days = Number(value);
  return PERIOD_OPTIONS.find((option) => option === days) ?? 7;
}

export function buildPeriodReport({
  events, copros, adminUserIds, paidUserEmails, syndicIdsWithCopro, nowMs, days,
}: {
  /** Événements des 2 × `days` derniers jours. */
  events: PeriodEvent[];
  copros: PeriodCopro[];
  adminUserIds: ReadonlySet<string>;
  paidUserEmails: ReadonlySet<string>;
  syndicIdsWithCopro: ReadonlySet<string>;
  nowMs: number;
  days: PeriodDays;
}): PeriodReport {
  const currentStart = nowMs - days * DAY_MS;
  const previousStart = nowMs - 2 * days * DAY_MS;
  const clientEvents = excludeInvitedSignups(excludeAdminEvents(events, adminUserIds));
  const clientCopros = copros.filter((copro) => !copro.syndic_id || !adminUserIds.has(copro.syndic_id));
  const time = (value: string | null) => (value ? Date.parse(value) : Number.NaN);
  const isPaid = (event: PeriodEvent) => paidUserEmails.has((event.user_email ?? '').toLowerCase());
  const isCancellation = (event: PeriodEvent) => event.event_type === 'subscription_cancelled' || event.event_type === 'trial_cancelled';

  const count = (from: number, to: number): PeriodCounts => {
    const inRange = (value: string | null) => time(value) >= from && time(value) < to;
    const scoped = clientEvents.filter((event) => inRange(event.created_at));
    const ofType = (type: string) => scoped.filter((event) => event.event_type === type).length;
    return {
      registrations: ofType('user_registered'),
      onboarding: clientCopros.filter((copro) => inRange(copro.created_at)).length,
      checkouts: ofType('begin_checkout'),
      trials: ofType('trial_started'),
      subscriptions: ofType('subscription_created'),
      cancellations: scoped.filter((event) => isCancellation(event) && isPaid(event)).length,
      trialCancellations: scoped.filter((event) => isCancellation(event) && !isPaid(event)).length,
      paymentFailures: ofType('payment_failed'),
    };
  };

  const end = nowMs + 1;
  const eventsOfType = (type: string) => clientEvents.filter((event) => event.event_type === type);
  const newUserIds = [...new Set(
    eventsOfType('user_registered')
      .filter((event) => time(event.created_at) >= currentStart)
      .flatMap((event) => (event.user_id ? [event.user_id] : [])),
  )];
  const onboarded = newUserIds.filter((id) => syndicIdsWithCopro.has(id)).length;
  const trials = eventsOfType('trial_started');

  return {
    days,
    current: count(currentStart, end),
    previous: count(previousStart, currentStart),
    last24h: count(nowMs - DAY_MS, end),
    blockedAtOnboarding: newUserIds.length - onboarded,
    conversion: {
      signupToOnboarding: newUserIds.length > 0 ? Math.round((onboarded / newUserIds.length) * 100) : null,
      onboardingToTrial: cohortConversionRate(
        clientCopros.map((copro) => ({ created_at: copro.created_at, user_id: copro.syndic_id, user_email: null })),
        trials,
        currentStart,
      ),
      trialToPaid: cohortConversionRate(trials, eventsOfType('subscription_created'), currentStart),
    },
  };
}

/** Variation en %, `null` quand la période précédente est vide. */
export function periodVariation(current: number, previous: number): number | null {
  return previous > 0 ? Math.round(((current - previous) / previous) * 100) : null;
}
