import 'server-only';

import { createAdminClient } from '@/lib/supabase/admin';

export type EmailSuppression = {
  email: string;
  reason: string | null;
  source: 'webhook' | 'admin';
  created_at: string;
  released_at: string | null;
};

export function normalizeSuppressionEmail(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

/** Bloque une adresse (rebond définitif ou décision admin) et la remet en vigueur si elle avait été débloquée. */
export async function suppressEmail(params: {
  email: string;
  reason?: string | null;
  source: 'webhook' | 'admin';
}): Promise<void> {
  const email = normalizeSuppressionEmail(params.email);
  if (!email) return;

  const admin = createAdminClient();
  await admin.from('email_suppressions').upsert({
    email,
    reason: params.reason ?? null,
    source: params.source,
    created_at: new Date().toISOString(),
    released_at: null,
  }, { onConflict: 'email' });
  await admin.from('profiles').update({ email_bounced_hard: true }).eq('email', email).eq('email_bounced_hard', false);
}

export async function releaseEmail(rawEmail: string): Promise<void> {
  const email = normalizeSuppressionEmail(rawEmail);
  if (!email) return;

  const admin = createAdminClient();
  await admin.from('email_suppressions').update({ released_at: new Date().toISOString() }).eq('email', email).is('released_at', null);
  await admin.from('profiles').update({ email_bounced_hard: false }).eq('email', email).eq('email_bounced_hard', true);
}

/** Adresses actuellement bloquées parmi `emails` (table de blocage et drapeau historique des profils). */
export async function getSuppressedEmails(emails: string[]): Promise<Set<string>> {
  const candidates = [...new Set(emails.map(normalizeSuppressionEmail).filter(Boolean))];
  const blocked = new Set<string>();
  if (candidates.length === 0) return blocked;

  const admin = createAdminClient();
  const [suppressions, profiles] = await Promise.all([
    admin.from('email_suppressions').select('email').is('released_at', null).in('email', candidates),
    admin.from('profiles').select('email').eq('email_bounced_hard', true).in('email', candidates),
  ]);

  for (const row of [...(suppressions.data ?? []), ...(profiles.data ?? [])] as Array<{ email: string | null }>) {
    const email = normalizeSuppressionEmail(row.email);
    if (email) blocked.add(email);
  }
  return blocked;
}
