// GET /api/admin/export/audit — CSV du journal d'audit, avec les filtres de /admin/journal.
import { NextRequest, NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/admin-request';
import {
  auditQuery, describeAuditRows, parseAdminAuditFilters, resolveAuditTarget,
  type AuditRow,
} from '@/lib/admin-audit';
import { collectExportRows, csvDate, csvResponse, EXPORT_MAX_ROWS, toCsv } from '@/lib/csv';
import { logAdminAction } from '@/lib/user-event-log';
import { EVENT_META } from '@/app/admin/AdminUserEventTimeline';

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const context = await getRequestAdmin();
  if (!context) return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });

  const filters = parseAdminAuditFilters((key) => request.nextUrl.searchParams.get(key));
  const target = await resolveAuditTarget(context.admin, filters.q);
  const now = new Date();

  const { rows, truncated, error } = await collectExportRows<AuditRow>(1000, async (limit, offset) => {
    const result = await auditQuery(context.admin, filters, target, now)
      .order('created_at', { ascending: false })
      .order('id')
      .range(offset, offset + limit - 1);
    return { rows: (result.data ?? null) as unknown as AuditRow[] | null, error: result.error?.message ?? null };
  });
  if (error) return NextResponse.json({ error: 'Export impossible' }, { status: 500 });

  const lines = (await describeAuditRows(context.admin, rows)).map(({ row, actor, targetUser, copro, details }) => [
    csvDate(row.created_at),
    actor,
    EVENT_META[row.event_type]?.label ?? row.event_type,
    targetUser?.email ?? '',
    copro?.nom ?? '',
    row.label,
    Object.keys(details).length > 0 ? JSON.stringify(details) : '',
  ]);
  if (truncated) lines.push([`Export tronqué aux ${EXPORT_MAX_ROWS} premières lignes`]);

  await logAdminAction({
    adminEmail: context.user.email ?? '',
    eventType: 'admin_export',
    label: `Export CSV journal d'audit — ${rows.length} ligne(s)`,
    metadata: { kind: 'audit', rows: rows.length, filters },
  });

  return csvResponse('journal-audit', toCsv(
    ['Date', 'Auteur', 'Action', 'Compte visé', 'Copropriété', 'Libellé', 'Détails'],
    lines,
  ));
}
