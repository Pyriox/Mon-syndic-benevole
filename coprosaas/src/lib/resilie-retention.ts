// Cycle de conservation après résiliation : avertissement J+60, suppression J+90
// (jamais moins de 30 jours après l'avertissement).
export const RESILIE_WARN_AFTER_DAYS = 60;
export const RESILIE_DELETE_AFTER_DAYS = 90;
export const RESILIE_MIN_NOTICE_DAYS = 30;

const DAY_MS = 86_400_000;

export function addDaysUtc(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/** Date de suppression annoncée dans l'e-mail d'avertissement envoyé à `warnedAt`. */
export function computeDeletionDate(resilieAt: Date, warnedAt: Date): Date {
  const standard = addDaysUtc(resilieAt, RESILIE_DELETE_AFTER_DAYS);
  const withNotice = addDaysUtc(warnedAt, RESILIE_MIN_NOTICE_DAYS);
  return standard.getTime() >= withNotice.getTime() ? standard : withNotice;
}

export function warningCutoff(now: Date): string {
  return addDaysUtc(now, -RESILIE_WARN_AFTER_DAYS).toISOString();
}

export function deletionCutoffs(now: Date): { resilieBefore: string; warnedBefore: string } {
  return {
    resilieBefore: addDaysUtc(now, -RESILIE_DELETE_AFTER_DAYS).toISOString(),
    warnedBefore: addDaysUtc(now, -RESILIE_MIN_NOTICE_DAYS).toISOString(),
  };
}
