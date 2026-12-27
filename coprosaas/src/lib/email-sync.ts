import 'server-only';

import {
  backfillEmailDeliveriesFromResend,
  syncEmailDeliveriesWithResend,
  type EmailDeliveryStatus,
} from '@/lib/email-delivery';
import { createAdminClient } from '@/lib/supabase/admin';

export type EmailSyncResult = {
  imported: number;
  updated: number;
  failed: number;
  errors: string[];
};

// Rattrapage des statuts : le webhook Resend reste la source principale.
const SYNC_LIMIT = 40;

/** Exécuté par le cron quotidien et le bouton « Synchroniser » de /admin/emails. */
export async function syncRecentEmailDeliveries(): Promise<EmailSyncResult> {
  const result: EmailSyncResult = { imported: 0, updated: 0, failed: 0, errors: [] };

  try {
    result.imported = await backfillEmailDeliveriesFromResend({ limit: 100 });
  } catch (error) {
    result.errors.push(error instanceof Error ? error.message : 'Import Resend impossible');
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('email_deliveries')
    .select('id, provider_message_id, status')
    .not('provider_message_id', 'is', null)
    .in('status', ['queued', 'sent', 'delivered'])
    .order('created_at', { ascending: false })
    .limit(SYNC_LIMIT);

  if (error) {
    result.errors.push(error.message);
    return result;
  }

  const summary = await syncEmailDeliveriesWithResend(
    ((data ?? []) as Array<{ id: string; provider_message_id: string | null; status: EmailDeliveryStatus }>).map((row) => ({
      id: row.id,
      providerMessageId: row.provider_message_id,
      status: row.status,
    })),
  );
  result.updated = summary.updated;
  result.failed = summary.failed;
  return result;
}
