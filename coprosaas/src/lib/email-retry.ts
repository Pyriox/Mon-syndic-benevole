// Templates relancés par les crons (rappels-appels, rappels-ag) à partir de
// email_deliveries : un échec n'est renvoyé que s'il en fait partie.
export const RETRYABLE_EMAIL_TEMPLATES: readonly string[] = [
  'appel_avis',
  'appel_rappel',
  'appel_rappel_j1',
  'appel_mise_en_demeure',
  'ag_convocation',
  'ag_convocation_reminder_j14',
  'ag_convocation_reminder_j7',
];

export function isRetryableEmailTemplate(templateKey: string | null | undefined): boolean {
  return !!templateKey && RETRYABLE_EMAIL_TEMPLATES.includes(templateKey);
}
