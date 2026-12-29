import { describe, expect, it } from 'vitest';
import { buildUsageReport, type UsageSession } from './usage';

const nowMs = Date.parse('2026-04-23T12:00:00.000Z');
const ago = (minutes: number) => new Date(nowMs - minutes * 60_000).toISOString();
const DAY = 1440;
const session = (user_id: string, startedMinutesAgo: number, durationMinutes = 0): UsageSession => ({
  user_id, started_at: ago(startedMinutesAgo), last_activity_at: ago(startedMinutesAgo - durationMinutes),
});

describe('buildUsageReport', () => {
  it('compte un utilisateur dans chaque période où il a été actif, hors admins', () => {
    const report = buildUsageReport({
      sessions: [
        session('a', 2 * DAY), session('a', 10 * DAY), session('b', 3 * DAY),
        session('b', 4 * DAY), session('c', 9 * DAY), session('admin', DAY),
      ],
      adminUserIds: new Set(['admin']),
      nowMs,
      days: 7,
    });

    expect(report.activeUsers).toEqual({ current: 2, previous: 2 });
    expect(report.sessions).toEqual({ current: 3, previous: 2 });
    expect(report.active24h).toBe(0);
  });

  it('mesure la durée sur les sessions terminées, y compris la dernière de chaque utilisateur', () => {
    const report = buildUsageReport({
      // La troisième est encore en cours : sa durée n'est pas définitive.
      sessions: [session('a', 2 * DAY, 20), session('b', DAY, 10), session('c', 60, 50)],
      adminUserIds: new Set(),
      nowMs,
      days: 7,
    });

    expect(report.avgSessionMinutes).toBe(15);
    expect(report.active24h).toBe(2);
  });
});
