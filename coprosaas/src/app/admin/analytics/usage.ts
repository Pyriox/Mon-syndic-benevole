// Activité des comptes sur la période choisie, d'après l'historique des sessions.
// `profiles.last_active_at` ne garde que la dernière visite : impossible d'y comparer deux périodes.
import type { PeriodDays } from './period';

export type UsageSession = {
  started_at: string | null;
  last_activity_at: string | null;
  user_id: string | null;
};

export type UsageReport = {
  activeUsers: { current: number; previous: number };
  active24h: number;
  sessions: { current: number; previous: number };
  /** En minutes, sur les sessions terminées de la période ; `null` s'il n'y en a aucune. */
  avgSessionMinutes: number | null;
};

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
// Au-delà de ce silence, la session est close (même délai que `upsert_user_session`).
const INACTIVITY_MS = 30 * MINUTE_MS;

export function buildUsageReport({
  sessions, adminUserIds, nowMs, days,
}: {
  /** Sessions démarrées sur les 2 × `days` derniers jours. */
  sessions: UsageSession[];
  adminUserIds: ReadonlySet<string>;
  nowMs: number;
  days: PeriodDays;
}): UsageReport {
  const currentStart = nowMs - days * DAY_MS;
  const previousStart = nowMs - 2 * days * DAY_MS;
  const parsed = sessions.flatMap((session) => {
    const start = Date.parse(session.started_at ?? '');
    if (!session.user_id || adminUserIds.has(session.user_id) || !Number.isFinite(start)) return [];
    const last = Date.parse(session.last_activity_at ?? '');
    return [{ userId: session.user_id, start, last: Number.isFinite(last) ? Math.max(last, start) : start }];
  });

  const current = parsed.filter((session) => session.start >= currentStart);
  const previous = parsed.filter((session) => session.start >= previousStart && session.start < currentStart);
  const users = (rows: typeof parsed) => new Set(rows.map((row) => row.userId)).size;
  const finished = current.filter((session) => nowMs - session.last >= INACTIVITY_MS);

  return {
    activeUsers: { current: users(current), previous: users(previous) },
    active24h: users(parsed.filter((session) => session.last >= nowMs - DAY_MS)),
    sessions: { current: current.length, previous: previous.length },
    avgSessionMinutes: finished.length > 0
      ? Math.round(finished.reduce((sum, session) => sum + (session.last - session.start), 0) / finished.length / MINUTE_MS)
      : null,
  };
}
