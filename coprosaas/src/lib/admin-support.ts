import type { createAdminClient } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/api-body';
import {
  SUPPORT_AUTOCLOSE_DAYS,
  SUPPORT_PAGE_SIZE,
  type AdminSupportTicket,
  type SupportAdmin,
  type SupportCounts,
  type SupportListParams,
  type SupportListView,
} from '@/lib/admin-support-types';

// Accès aux tickets support côté admin. Filtres, pagination, dernier message et compteurs
// sont calculés en base (supabase/migrations/20261228_admin_support.sql).
type AdminClient = ReturnType<typeof createAdminClient>;

export type SupportAttentionSummary = {
  pendingCount: number;
  openCount: number;
  inProgressCount: number;
  error: string | null;
};

const EMPTY_COUNTS: SupportCounts = { total: 0, pending: 0, ouvert: 0, en_cours: 0, resolu: 0 };

export function parseSupportListParams(get: (key: string) => string | null | undefined): SupportListParams {
  const status = get('status');
  const assignee = get('assignee');
  const ticket = get('ticket');
  return {
    status: status === 'pending' || status === 'ouvert' || status === 'en_cours' || status === 'resolu' ? status : 'all',
    q: (get('q') ?? '').trim().slice(0, 200),
    assignee: assignee === 'me' || assignee === 'none' ? assignee : 'all',
    page: Math.max(1, Math.trunc(Number(get('page'))) || 1),
    ticket: isUuid(ticket) ? ticket : null,
  };
}

type ListResult = { total: number; rows: AdminSupportTicket[]; counts: SupportCounts };

async function callList(admin: AdminClient, args: Record<string, unknown>) {
  const { data, error } = await admin.rpc('admin_support_list', args);
  if (error) {
    console.error('[admin-support] admin_support_list a échoué :', error.message);
    return { data: null, error: error.message };
  }
  return { data: data as ListResult, error: null };
}

export async function loadAdminSupportView(
  admin: AdminClient,
  params: SupportListParams,
  meId: string,
): Promise<SupportListView> {
  const listArgs = (page: number) => ({
    p_status: params.status,
    p_search: params.q,
    p_assignee: params.assignee,
    p_me: meId,
    p_limit: SUPPORT_PAGE_SIZE,
    p_offset: (page - 1) * SUPPORT_PAGE_SIZE,
  });

  let page = params.page;
  let result = await callList(admin, listArgs(page));
  // Page devenue vide (tickets clôturés ou réassignés entre-temps) : on revient à la dernière.
  if (result.data && result.data.rows.length === 0 && result.data.total > 0 && page > 1) {
    page = Math.ceil(result.data.total / SUPPORT_PAGE_SIZE);
    result = await callList(admin, listArgs(page));
  }

  if (!result.data) {
    return { tickets: [], total: 0, page: 1, counts: EMPTY_COUNTS, selected: null, error: result.error };
  }

  let selected = result.data.rows.find((ticket) => ticket.id === params.ticket) ?? null;
  let error: string | null = null;
  if (params.ticket && !selected) {
    const single = await callList(admin, { p_ticket: params.ticket, p_limit: 1 });
    selected = single.data?.rows[0] ?? null;
    error = single.error;
  }

  return {
    tickets: result.data.rows,
    total: result.data.total,
    page,
    counts: result.data.counts,
    selected,
    error,
  };
}

export async function getSupportAttentionSummary(admin: AdminClient): Promise<SupportAttentionSummary> {
  const { data, error } = await admin.rpc('admin_support_summary');
  if (error) {
    console.error('[admin-support] admin_support_summary a échoué :', error.message);
    return { pendingCount: 0, openCount: 0, inProgressCount: 0, error: error.message };
  }
  const summary = data as { pending: number; open: number; in_progress: number };
  return { pendingCount: summary.pending, openCount: summary.open, inProgressCount: summary.in_progress, error: null };
}

export async function fetchSupportAdmins(admin: AdminClient): Promise<SupportAdmin[]> {
  const { data, error } = await admin.rpc('admin_support_admins');
  if (error) {
    console.error('[admin-support] admin_support_admins a échoué :', error.message);
    return [];
  }
  return (data ?? []) as SupportAdmin[];
}

/** Clôture les tickets dont la réponse admin est restée sans suite. Appelé par le cron quotidien. */
export async function autoCloseStaleSupportTickets(admin: AdminClient): Promise<{ closed: number; error: string | null }> {
  const { data, error } = await admin.rpc('admin_support_autoclose', { p_days: SUPPORT_AUTOCLOSE_DAYS });
  if (error) return { closed: 0, error: error.message };
  return { closed: (data as number) ?? 0, error: null };
}
