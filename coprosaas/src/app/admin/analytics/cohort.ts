// Rapprochement d'événements par utilisateur, partagé par les métriques et le rapport par période.
import { ADMIN_EMAIL } from '@/lib/admin-config';

export type IdentifiedEvent = {
  created_at: string | null;
  user_email: string | null;
  user_id: string | null;
};

/** `metadata.source` des inscriptions, à sélectionner avec les événements. */
export const EVENT_SOURCE_COLUMN = 'source:metadata->>source';

/** Un copropriétaire invité rejoint une copropriété : ce n'est pas une acquisition. */
export function excludeInvitedSignups<T extends { event_type: string; source?: string | null }>(rows: T[]): T[] {
  return rows.filter((row) => !(row.event_type === 'user_registered' && row.source === 'invitation'));
}

export function excludeAdminEvents<T extends IdentifiedEvent>(rows: T[], adminUserIds: ReadonlySet<string>): T[] {
  return rows.filter((row) => {
    if (row.user_id) return !adminUserIds.has(row.user_id);
    return (row.user_email ?? '').trim().toLowerCase() !== ADMIN_EMAIL;
  });
}

/** Clés d'identité d'un événement : user_id et/ou email (tous les événements n'ont pas les deux). */
export function identityKeys(event: IdentifiedEvent): string[] {
  const keys: string[] = [];
  if (event.user_id) keys.push(`id:${event.user_id}`);
  const email = (event.user_email ?? '').trim().toLowerCase();
  if (email) keys.push(`mail:${email}`);
  return keys;
}

/**
 * Taux de conversion par cohorte : part des utilisateurs entrés dans l'étape `starts`
 * depuis `sinceMs` qui ont ensuite un événement `ends` (même utilisateur, date >= entrée).
 * Contrairement à un rapport de volumes bruts, le résultat reste dans [0, 100].
 */
export function cohortConversionRate(starts: IdentifiedEvent[], ends: IdentifiedEvent[], sinceMs: number): number | null {
  const endTimesByKey = new Map<string, number[]>();
  for (const end of ends) {
    const ts = end.created_at ? Date.parse(end.created_at) : Number.NaN;
    if (!Number.isFinite(ts)) continue;
    for (const key of identityKeys(end)) {
      const list = endTimesByKey.get(key);
      if (list) list.push(ts);
      else endTimesByKey.set(key, [ts]);
    }
  }

  const cohort = new Map<string, { ts: number; keys: string[] }>();
  for (const start of starts) {
    const ts = start.created_at ? Date.parse(start.created_at) : Number.NaN;
    const keys = identityKeys(start);
    if (!Number.isFinite(ts) || ts < sinceMs || keys.length === 0) continue;
    const existing = cohort.get(keys[0]);
    if (!existing || ts < existing.ts) cohort.set(keys[0], { ts, keys });
  }
  if (cohort.size === 0) return null;

  let converted = 0;
  for (const { ts, keys } of cohort.values()) {
    if (keys.some((key) => (endTimesByKey.get(key) ?? []).some((endTs) => endTs >= ts))) converted += 1;
  }
  return Math.round((converted / cohort.size) * 100);
}
