import { createAdminClient } from '@/lib/supabase/admin';

type AdminClient = ReturnType<typeof createAdminClient>;
type AdminListUsersResponse = Awaited<ReturnType<AdminClient['auth']['admin']['listUsers']>>;
export type AdminAuthUser = AdminListUsersResponse['data']['users'][number];

export interface AdminAuthUsersResult {
  users: AdminAuthUser[];
  total: number;
  truncated: boolean;
  pagesFetched: number;
}

export async function listAllAdminAuthUsers(
  admin: AdminClient,
  perPage = 200,
  maxPages?: number,
): Promise<AdminAuthUsersResult> {
  const users: AdminAuthUser[] = [];
  let page = 1;
  let total = 0;
  let truncated = false;
  let pagesFetched = 0;
  const safePerPage = Math.max(1, Math.trunc(perPage));
  const safeMaxPages = maxPages && maxPages > 0 ? Math.trunc(maxPages) : null;

  while (true) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: safePerPage });
    if (error) throw error;
    pagesFetched += 1;

    const batch = data.users ?? [];
    const meta = data as { total?: number };
    if (typeof meta.total === 'number') total = meta.total;
    users.push(...batch);

    const reachedKnownTotal = total > 0 && users.length >= total;
    const reachedLastPage = batch.length < safePerPage;

    if (reachedKnownTotal || reachedLastPage) {
      break;
    }

    if (safeMaxPages && pagesFetched >= safeMaxPages) {
      truncated = true;
      break;
    }

    page += 1;
  }

  return {
    users,
    total: total || users.length,
    truncated,
    pagesFetched,
  };
}

export async function findAdminAuthUserByEmail(
  admin: AdminClient,
  email: string,
  perPage = 200,
  maxPages?: number,
): Promise<AdminAuthUser | null> {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail) return null;

  // Chemin rapide : lookup indexé en base (au lieu de parcourir toutes les pages Auth).
  // Toute erreur retombe sur le parcours paginé ci-dessous.
  try {
    const { data: userId, error: rpcError } = await admin.rpc('find_auth_user_id_by_email', { user_email: normalizedEmail });
    if (!rpcError) {
      if (typeof userId !== 'string') return null;
      const { data: byId, error: byIdError } = await admin.auth.admin.getUserById(userId);
      if (!byIdError && byId?.user) return byId.user;
    }
  } catch {
    // RPC indisponible : repli sur le parcours paginé
  }

  let page = 1;
  let total = 0;
  let pagesFetched = 0;
  const safePerPage = Math.max(1, Math.trunc(perPage));
  const safeMaxPages = maxPages && maxPages > 0 ? Math.trunc(maxPages) : null;

  while (true) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: safePerPage });
    if (error) throw error;
    pagesFetched += 1;

    const batch = data.users ?? [];
    const meta = data as { total?: number };
    if (typeof meta.total === 'number') total = meta.total;

    const found = batch.find((user) => user.email?.toLowerCase() === normalizedEmail);
    if (found) return found;

    const reachedKnownTotal = total > 0 && pagesFetched * safePerPage >= total;
    const reachedLastPage = batch.length < safePerPage;
    if (reachedKnownTotal || reachedLastPage || (safeMaxPages && pagesFetched >= safeMaxPages)) {
      break;
    }

    page += 1;
  }

  return null;
}
