import 'server-only';

import type { createAdminClient } from '@/lib/supabase/admin';
import { EMAIL_TROUBLE_STATUSES } from '@/lib/admin-list-filters';

// Données des alertes de l'accueil admin qui ne viennent pas des agrégats SQL.
type AdminClient = ReturnType<typeof createAdminClient>;

const DAY_MS = 86_400_000;

/** E-mails échoués, rejetés ou signalés sur 7 jours. */
export async function countEmailIncidents(
  admin: AdminClient,
  now: Date,
): Promise<{ count: number; error: string | null }> {
  const { count, error } = await admin
    .from('email_deliveries')
    .select('id', { count: 'exact', head: true })
    .in('status', EMAIL_TROUBLE_STATUSES)
    .gte('created_at', new Date(now.getTime() - 7 * DAY_MS).toISOString());
  return { count: count ?? 0, error: error?.message ?? null };
}
