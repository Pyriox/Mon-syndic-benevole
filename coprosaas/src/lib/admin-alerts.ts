import 'server-only';

import type { createAdminClient } from '@/lib/supabase/admin';
import { EMAIL_TROUBLE_STATUSES } from '@/lib/admin-list-filters';

// Données des alertes de l'accueil admin qui ne viennent pas des agrégats SQL.
type AdminClient = ReturnType<typeof createAdminClient>;

const DAY_MS = 86_400_000;

export type TrialEnding = { id: string; nom: string; plan_period_end: string };

/** Essais Stripe qui se terminent dans les 7 jours, hors copropriétés des comptes admin. */
export async function fetchTrialsEndingSoon(
  admin: AdminClient,
  now: Date,
): Promise<{ rows: TrialEnding[]; error: string | null }> {
  const [trials, admins] = await Promise.all([
    admin
      .from('coproprietes')
      .select('id, nom, syndic_id, plan_period_end')
      .or('plan.is.null,plan.eq.essai')
      .gte('plan_period_end', now.toISOString())
      .lte('plan_period_end', new Date(now.getTime() + 7 * DAY_MS).toISOString())
      .order('plan_period_end')
      .limit(200),
    admin.from('admin_users').select('user_id'),
  ]);
  const error = trials.error ?? admins.error;
  if (error) return { rows: [], error: error.message };

  const adminIds = new Set((admins.data ?? []).map((row) => row.user_id as string));
  const rows = (trials.data ?? [])
    .filter((row) => !row.syndic_id || !adminIds.has(row.syndic_id as string))
    .map((row) => ({ id: row.id as string, nom: row.nom as string, plan_period_end: row.plan_period_end as string }));
  return { rows, error: null };
}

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
