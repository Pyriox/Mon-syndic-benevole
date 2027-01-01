// Templates relancés par les crons (rappels-appels, rappels-ag) à partir de
// email_deliveries : un échec n'est renvoyé que s'il en fait partie.
import type { SupabaseClient } from '@supabase/supabase-js';

export const RETRYABLE_EMAIL_TEMPLATES: readonly string[] = [
  'appel_avis',
  'appel_rappel',
  'appel_rappel_j1',
  'appel_mise_en_demeure',
  'ag_convocation',
  'ag_convocation_reminder_j14',
  'ag_convocation_reminder_j7',
  'ag_pv',
  'ag_annulation',
];

export function isRetryableEmailTemplate(templateKey: string | null | undefined): boolean {
  return !!templateKey && RETRYABLE_EMAIL_TEMPLATES.includes(templateKey);
}

/** Après un envoi réussi, les anciens échecs du même e-mail ne doivent plus être relancés. */
export async function abandonEmailRetries(
  admin: SupabaseClient,
  { agId, templateKey, emails }: { agId: string; templateKey: string; emails: string[] },
): Promise<void> {
  const recipients = [...new Set(emails.map((email) => email.trim().toLowerCase()).filter(Boolean))];
  for (let i = 0; i < recipients.length; i += 200) {
    const { error } = await admin
      .from('email_deliveries')
      .update({ next_retry_at: null })
      .eq('ag_id', agId)
      .eq('template_key', templateKey)
      .eq('status', 'failed')
      .in('recipient_email', recipients.slice(i, i + 200));
    if (error) console.error('[email-retry] anciens échecs non clos :', error.message);
  }
}
