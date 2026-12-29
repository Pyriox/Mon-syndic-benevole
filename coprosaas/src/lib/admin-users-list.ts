import 'server-only';

import { listAllAdminAuthUsers } from '@/lib/admin-auth-users';
import type { parseAdminUsersFilters } from '@/lib/admin-list-filters';
import { fetchAdminUsersOverview, type AdminUserRow } from '@/lib/admin-overview';
import { matchesStatus, splitLinkedCopros, type AccountRow, type LinkedCopro } from '@/lib/admin-users';
import { collectExportRows } from '@/lib/csv';
import { getPendingDeletion } from '@/lib/pending-deletion';
import type { createAdminClient } from '@/lib/supabase/admin';

type AdminClient = ReturnType<typeof createAdminClient>;
type Filters = ReturnType<typeof parseAdminUsersFilters>;

// Au-delà, l'URL d'un filtre `in` dépasse ce que PostgREST accepte.
const CHUNK = 100;

/** Exécute une lecture `in (…)` par lots et garde la première erreur. */
async function readByChunks<T>(
  values: string[],
  read: (chunk: string[]) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
) {
  const chunks = Array.from({ length: Math.ceil(values.length / CHUNK) }, (_, i) => values.slice(i * CHUNK, (i + 1) * CHUNK));
  const results = await Promise.all(chunks.map(read));
  return {
    rows: results.flatMap((result) => (result.data ?? []) as T[]),
    error: results.find((result) => result.error)?.error?.message ?? null,
  };
}

/** Rattache à chaque compte ses copropriétés (comme syndic et comme copropriétaire). */
async function loadLinks(admin: AdminClient, users: AdminUserRow[]) {
  const userIds = users.map((user) => user.id);
  const emails = [...new Set(users.flatMap((user) => (user.email ? [user.email, user.email.toLowerCase()] : [])))];
  type MemberLink = { user_id: string | null; email: string | null; copropriete_id: string };

  const [managed, byUser, byEmail] = await Promise.all([
    readByChunks<LinkedCopro & { syndic_id: string }>(userIds, (chunk) => admin.from('coproprietes').select('id, nom, plan, plan_id, syndic_id').in('syndic_id', chunk)),
    readByChunks<MemberLink>(userIds, (chunk) => admin.from('coproprietaires').select('user_id, email, copropriete_id').in('user_id', chunk)),
    readByChunks<MemberLink>(emails, (chunk) => admin.from('coproprietaires').select('user_id, email, copropriete_id').in('email', chunk)),
  ]);
  const memberLinks = [...byUser.rows, ...byEmail.rows];
  const memberCopros = await readByChunks<LinkedCopro>(
    [...new Set(memberLinks.map((link) => link.copropriete_id))],
    (chunk) => admin.from('coproprietes').select('id, nom, plan, plan_id').in('id', chunk),
  );
  const coproById = new Map(memberCopros.rows.map((copro) => [copro.id, copro]));

  const managedByUser = new Map<string, LinkedCopro[]>();
  for (const copro of managed.rows) {
    managedByUser.set(copro.syndic_id, [...(managedByUser.get(copro.syndic_id) ?? []), copro]);
  }
  // Clés : identifiant du compte ou adresse en minuscules.
  const memberByKey = new Map<string, LinkedCopro[]>();
  for (const link of memberLinks) {
    const copro = coproById.get(link.copropriete_id);
    if (!copro) continue;
    for (const key of [link.user_id, link.email?.toLowerCase()]) {
      if (key) memberByKey.set(key, [...(memberByKey.get(key) ?? []), copro]);
    }
  }

  return {
    error: managed.error ?? byUser.error ?? byEmail.error ?? memberCopros.error,
    linksOf: (user: AdminUserRow) => splitLinkedCopros(
      managedByUser.get(user.id) ?? [],
      [...(memberByKey.get(user.id) ?? []), ...(memberByKey.get(user.email?.toLowerCase() ?? '') ?? [])],
    ),
  };
}

/** Suppressions programmées : lisibles uniquement dans les métadonnées Auth. `null` si illisibles. */
async function loadPendingDeletions(admin: AdminClient) {
  try {
    const { users } = await listAllAdminAuthUsers(admin, 1000);
    return new Map(users.flatMap((account) => {
      const pending = getPendingDeletion(account.app_metadata);
      return pending ? [[account.id, pending.scheduled_for] as const] : [];
    }));
  } catch (error) {
    console.error('[admin-users] Lecture des comptes Auth impossible :', error);
    return null;
  }
}

/**
 * Comptes filtrés, avec leurs copropriétés. Le filtre de statut n'existe pas en base :
 * il impose alors de tout charger avant de paginer.
 */
export async function fetchAccounts(
  admin: AdminClient,
  { status, ...query }: Filters,
  page: { offset: number; limit: number } | 'all',
) {
  const loadAll = page === 'all' || status !== 'all';
  // `total` n'est connu à l'avance que pour une page lue en base.
  const readRows = async (): Promise<{ rows: AdminUserRow[]; total: number | null; truncated: boolean; error: string | null }> => {
    if (loadAll) {
      const all = await collectExportRows<AdminUserRow>(200, async (limit, offset) => {
        const result = await fetchAdminUsersOverview(admin, { ...query, limit, offset });
        return { rows: result.data?.rows ?? null, error: result.error };
      });
      return { ...all, total: null };
    }
    const result = await fetchAdminUsersOverview(admin, { ...query, ...page });
    return { rows: result.data?.rows ?? [], total: result.data?.total ?? 0, truncated: false, error: result.error };
  };
  const [source, pending] = await Promise.all([readRows(), loadPendingDeletions(admin)]);
  const links = await loadLinks(admin, source.rows);

  let accounts: AccountRow[] = source.rows.map((user) => ({
    ...user, ...links.linksOf(user), pendingDeletion: pending?.get(user.id) ?? null,
  }));
  let error = source.error;
  let total = source.total ?? accounts.length;

  if (status !== 'all') {
    // Une source manquante donnerait une liste vide trompeuse.
    if ((status === 'deletion' && !pending) || ((status === 'unpaid' || status === 'no_copro') && links.error)) {
      error ??= 'Filtre indisponible';
    }
    const now = new Date();
    accounts = error ? [] : accounts.filter((account) => matchesStatus(account, status, now));
    total = accounts.length;
    if (page !== 'all') accounts = accounts.slice(page.offset, page.offset + page.limit);
  }

  return { accounts, total, truncated: source.truncated, error, linksError: links.error, deletionsUnknown: !pending };
}
