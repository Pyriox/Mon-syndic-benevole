// GET /api/admin/export/users — CSV des comptes, avec les filtres de /admin/utilisateurs.
import { NextRequest, NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/admin-request';
import { parseAdminUsersFilters } from '@/lib/admin-list-filters';
import { fetchAdminUsersOverview, type AdminUserRow } from '@/lib/admin-overview';
import { csvResponse, collectExportRows, csvDate, EXPORT_MAX_ROWS, toCsv } from '@/lib/csv';
import { lastVisitAt } from '@/lib/admin-users';
import { logAdminAction } from '@/lib/user-event-log';

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const context = await getRequestAdmin();
  if (!context) return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });

  const filters = parseAdminUsersFilters((key) => request.nextUrl.searchParams.get(key));
  const { rows, truncated, error } = await collectExportRows<AdminUserRow>(200, async (limit, offset) => {
    const result = await fetchAdminUsersOverview(context.admin, { ...filters, limit, offset });
    return { rows: result.data?.rows ?? null, error: result.error };
  });
  if (error) return NextResponse.json({ error: 'Export impossible' }, { status: 500 });

  const lines = rows.map((user) => [
    user.email,
    user.full_name,
    user.is_admin ? 'admin' : user.meta_role === 'copropriétaire' ? 'membre' : 'syndic',
    !!user.email_confirmed_at,
    user.suspended,
    user.tickets,
    csvDate(user.created_at),
    csvDate(lastVisitAt(user.last_active_at, user.last_sign_in_at)),
  ]);
  if (truncated) lines.push([`Export tronqué aux ${EXPORT_MAX_ROWS} premières lignes`]);

  await logAdminAction({
    adminEmail: context.user.email ?? '',
    eventType: 'admin_export',
    label: `Export CSV utilisateurs — ${rows.length} ligne(s)`,
    metadata: { kind: 'users', rows: rows.length, filters },
  });

  return csvResponse('utilisateurs', toCsv(
    ['E-mail', 'Nom', 'Rôle', 'E-mail vérifié', 'Suspendu', 'Tickets ouverts', 'Inscrit le', 'Dernière activité'],
    lines,
  ));
}
