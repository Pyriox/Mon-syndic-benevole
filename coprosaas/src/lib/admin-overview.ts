import 'server-only';

import type { createAdminClient } from '@/lib/supabase/admin';

// Wrappers typés des RPC d'agrégation admin (supabase/migrations/20261227_admin_aggregates.sql).
// Filtres, tri, pagination et compteurs sont calculés en base : aucune table n'est chargée en entier.
type AdminClient = ReturnType<typeof createAdminClient>;

export type AdminRpcResult<T> = { data: T | null; error: string | null };

export type AdminUserRow = {
  id: string;
  email: string | null;
  full_name: string;
  meta_role: string | null;
  is_admin: boolean;
  email_confirmed_at: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  last_active_at: string | null;
  suspended: boolean;
  tickets: number;
};

export type AdminUsersOverview = { total: number; rows: AdminUserRow[] };

export type AdminUsersKpis = {
  total: number;
  syndics: number;
  members: number;
  syndics_verified: number;
  members_verified: number;
  unconfirmed: number;
  unconfirmed_old: number;
  new_7d: number;
  new_30d: number;
  inactive_30d: number;
  ticket_users: number;
};

export type AdminCoproRow = {
  id: string;
  nom: string;
  adresse: string | null;
  code_postal: string | null;
  ville: string | null;
  nombre_lots: number | null;
  plan: string | null;
  plan_id: string | null;
  syndic_id: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  plan_period_end: string | null;
  plan_cancel_at_period_end: boolean | null;
  created_at: string;
  syndic_name: string | null;
  syndic_email: string | null;
  lots_count: number;
  members_count: number;
  ag_count: number;
  depenses_total: number;
  open_incidents: number;
  health: number;
};

export type AdminCoprosOverview = {
  total: number;
  rows: AdminCoproRow[];
  summary: { orphaned: number; no_lots: number; no_members: number; critical: number };
  stats: { total: number; actif: number; essai: number; inactif: number; resilie: number; passe_du: number; lots: number; members: number };
};

export type AdminCoproStats = {
  total: number;
  real_total: number;
  actif: number;
  essai: number;
  passe_du: number;
  passe_du_recent: number;
  had_stripe: number;
  churned: number;
  plan_breakdown: Record<string, number>;
  upcoming_renewals: number;
  upcoming_renewal_names: string[];
  top: Array<{ id: string; nom: string; members: number; lots: number; ags: number }>;
};

async function callRpc<T>(admin: AdminClient, fn: string, args?: Record<string, unknown>): Promise<AdminRpcResult<T>> {
  const { data, error } = await admin.rpc(fn, args);
  if (error) {
    console.error(`[admin-overview] ${fn} a échoué :`, error.message);
    return { data: null, error: error.message };
  }
  return { data: data as T, error: null };
}

export function fetchAdminUsersOverview(
  admin: AdminClient,
  params: {
    search?: string;
    role?: 'all' | 'admin' | 'syndic' | 'membre';
    verified?: 'all' | 'yes' | 'no';
    sort?: 'last_active' | 'created' | 'tickets';
    order?: 'asc' | 'desc';
    limit?: number;
    offset?: number;
  },
) {
  return callRpc<AdminUsersOverview>(admin, 'admin_users_overview', {
    p_search: params.search ?? '',
    p_role: params.role ?? 'all',
    p_verified: params.verified ?? 'all',
    p_sort: params.sort ?? 'last_active',
    p_order: params.order ?? 'desc',
    p_limit: params.limit ?? 25,
    p_offset: params.offset ?? 0,
  });
}

export function fetchAdminUsersKpis(admin: AdminClient) {
  return callRpc<AdminUsersKpis>(admin, 'admin_users_kpis');
}

export function fetchAdminCoprosOverview(
  admin: AdminClient,
  params: {
    plan?: string;
    search?: string;
    orphaned?: boolean;
    noLots?: boolean;
    noMembers?: boolean;
    risk?: boolean;
    sort?: string;
    order?: 'asc' | 'desc';
    limit?: number;
    offset?: number;
  },
) {
  return callRpc<AdminCoprosOverview>(admin, 'admin_copros_overview', {
    p_plan: params.plan ?? '',
    p_search: params.search ?? '',
    p_orphaned: params.orphaned ?? false,
    p_no_lots: params.noLots ?? false,
    p_no_members: params.noMembers ?? false,
    p_risk: params.risk ?? false,
    p_sort: params.sort ?? 'created',
    p_order: params.order ?? 'desc',
    p_limit: params.limit ?? 20,
    p_offset: params.offset ?? 0,
  });
}

export function fetchAdminCoproStats(admin: AdminClient) {
  return callRpc<AdminCoproStats>(admin, 'admin_copro_stats');
}
