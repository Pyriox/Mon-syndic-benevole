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
// Resend limite le débit (2 requêtes/s) et la fonction dure au plus 60 s : 50 envois par passage.
const SYNC_LIMIT = 50;

type SyncRow = { id: string; provider_message_id: string | null; status: EmailDeliveryStatus };

/**
 * Les envois jamais confirmés passent en premier, les moins récemment vérifiés d'abord
 * (`updated_at` est mis à jour à chaque vérification) : la file tourne sur tout l'historique.
 * Les envois « livrés » ne comblent que les places restantes, pour rattraper d'éventuelles ouvertures manquées.
 */
async function selectSyncCandidates(admin: ReturnType<typeof createAdminClient>): Promise<{ rows: SyncRow[]; error: string | null }> {
  const fetchStatuses = (statuses: EmailDeliveryStatus[], limit: number) => admin
    .from('email_deliveries')
    .select('id, provider_message_id, status')
    .not('provider_message_id', 'is', null)
    .in('status', statuses)
    .order('updated_at', { ascending: true })
    .limit(limit);

  const pending = await fetchStatuses(['queued', 'sent'], SYNC_LIMIT);
  if (pending.error) return { rows: [], error: pending.error.message };

  const rows = (pending.data ?? []) as SyncRow[];
  if (rows.length < SYNC_LIMIT) {
    const delivered = await fetchStatuses(['delivered'], SYNC_LIMIT - rows.length);
    if (delivered.error) return { rows, error: delivered.error.message };
    rows.push(...((delivered.data ?? []) as SyncRow[]));
  }
  return { rows, error: null };
}

/** Exécuté par le cron quotidien et le bouton « Synchroniser » de /admin/emails. */
export async function syncRecentEmailDeliveries(): Promise<EmailSyncResult> {
  const result: EmailSyncResult = { imported: 0, updated: 0, failed: 0, errors: [] };

  try {
    result.imported = await backfillEmailDeliveriesFromResend({ limit: 100 });
  } catch (error) {
    result.errors.push(error instanceof Error ? error.message : 'Import Resend impossible');
  }

  const admin = createAdminClient();
  const { rows, error } = await selectSyncCandidates(admin);
  if (error) {
    result.errors.push(error);
    return result;
  }

  const summary = await syncEmailDeliveriesWithResend(
    rows.map((row) => ({
      id: row.id,
      providerMessageId: row.provider_message_id,
      status: row.status,
    })),
  );
  result.updated = summary.updated;
  result.failed = summary.failed;
  return result;
}
