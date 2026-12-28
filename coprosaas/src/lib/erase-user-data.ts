// ============================================================
// Effacement des données personnelles d'un utilisateur (RGPD art. 17)
// Appelé avant la suppression du compte auth : suppression volontaire,
// cron comptes dormants, cron comptes non vérifiés.
// ============================================================
import { createHash } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

// Conservés 10 ans (obligation comptable) mais pseudonymisés à l'effacement.
export const RETAINED_BILLING_EVENT_TYPES = [
  'trial_started',
  'trial_cancelled',
  'subscription_created',
  'subscription_cancelled',
  'payment_succeeded',
  'payment_failed',
] as const;

// E-mails à valeur probante (convocations, PV, appels de fonds) : conservés 5 ans.
export const EVIDENCE_EMAIL_TYPES = [
  'convocation_ag',
  'pv_ag',
  'ag_convocation_reminder',
  'appel_de_fonds_avis',
  'appel_de_fonds_rappel',
  'appel_de_fonds_rappel_impaye',
] as const;

export type ErasureReason = 'user_request' | 'admin_deletion' | 'dormant_account' | 'unverified_account';

export type ErasureResult = { ok: boolean; errors: string[] };

export function anonymizedEmailFor(userId: string): string {
  const digest = createHash('sha256').update(userId).digest('hex').slice(0, 16);
  return `deleted-${digest}@anonymise.invalid`;
}

export async function eraseUserPersonalData(
  admin: SupabaseClient,
  { userId, email, reason }: { userId: string; email: string | null | undefined; reason: ErasureReason },
): Promise<ErasureResult> {
  const errors: string[] = [];
  const normalizedEmail = email?.trim().toLowerCase() || null;
  const billingList = `(${RETAINED_BILLING_EVENT_TYPES.join(',')})`;
  const evidenceList = `(${EVIDENCE_EMAIL_TYPES.join(',')})`;
  const placeholder = anonymizedEmailFor(userId);

  const track = (step: string, error: { message: string } | null) => {
    if (error) errors.push(`${step}: ${error.message}`);
  };

  // 1. Journal d'activité : suppression, sauf événements de facturation (pseudonymisés)
  // et actions d'administration (piste d'audit, purgée à 24 mois).
  const eventFilters: Array<[string, string]> = [['user_id', userId]];
  if (normalizedEmail) eventFilters.push(['user_email', normalizedEmail]);

  for (const [column, value] of eventFilters) {
    const { error: delError } = await admin
      .from('user_events')
      .delete()
      .eq(column, value)
      .not('event_type', 'in', billingList)
      .not('event_type', 'like', 'admin\\_%');
    track(`user_events.delete(${column})`, delError);

    const { error: anonError } = await admin
      .from('user_events')
      .update({ user_email: placeholder, user_id: null })
      .eq(column, value)
      .in('event_type', [...RETAINED_BILLING_EVENT_TYPES]);
    track(`user_events.anonymize(${column})`, anonError);
  }

  // 2. Historique d'envoi d'e-mails : suppression, sauf e-mails à valeur probante
  if (normalizedEmail) {
    const { error: mailError } = await admin
      .from('email_deliveries')
      .delete()
      .eq('recipient_email', normalizedEmail)
      .or(`legal_event_type.is.null,legal_event_type.not.in.${evidenceList}`);
    track('email_deliveries.delete', mailError);
  }

  // 3. Tickets de support (messages supprimés en cascade)
  const ticketFilters: Array<[string, string]> = [['user_id', userId]];
  if (normalizedEmail) ticketFilters.push(['user_email', normalizedEmail]);

  for (const [column, value] of ticketFilters) {
    const { error: ticketError } = await admin.from('support_tickets').delete().eq(column, value);
    track(`support_tickets.delete(${column})`, ticketError);
  }

  // user_sessions et app_notifications sont supprimés en cascade avec le compte auth.

  // 4. Trace anonymisée de l'effacement (preuve de réponse à une demande)
  if (errors.length === 0) {
    const { error: traceError } = await admin.from('user_events').insert({
      user_id: null,
      user_email: placeholder,
      event_type: 'account_erased',
      label: 'Données personnelles effacées',
      severity: 'info',
      metadata: { reason },
    });
    track('user_events.trace', traceError);
  }

  return { ok: errors.length === 0, errors };
}
