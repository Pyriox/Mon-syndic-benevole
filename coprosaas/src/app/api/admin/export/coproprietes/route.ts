// GET /api/admin/export/coproprietes — CSV des copropriétés, avec les filtres de /admin/coproprietes.
import { NextRequest, NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/admin-request';
import { parseAdminCoprosFilters } from '@/lib/admin-list-filters';
import { fetchAdminCoprosOverview, type AdminCoproRow } from '@/lib/admin-overview';
import { collectExportRows, csvDate, csvResponse, EXPORT_MAX_ROWS, toCsv } from '@/lib/csv';
import { logAdminAction } from '@/lib/user-event-log';

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const context = await getRequestAdmin();
  if (!context) return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });

  const filters = parseAdminCoprosFilters((key) => request.nextUrl.searchParams.get(key));
  const { rows, truncated, error } = await collectExportRows<AdminCoproRow>(200, async (limit, offset) => {
    const result = await fetchAdminCoprosOverview(context.admin, { ...filters, limit, offset });
    return { rows: result.data?.rows ?? null, error: result.error };
  });
  if (error) return NextResponse.json({ error: 'Export impossible' }, { status: 500 });

  const lines = rows.map((copro) => [
    copro.nom,
    copro.code_postal,
    copro.ville,
    copro.syndic_name,
    copro.syndic_email,
    copro.plan ?? 'essai',
    copro.plan_id,
    csvDate(copro.plan_period_end),
    copro.lots_count,
    copro.members_count,
    copro.ag_count,
    copro.depenses_total,
    copro.open_incidents,
    copro.health,
    csvDate(copro.created_at),
  ]);
  if (truncated) lines.push([`Export tronqué aux ${EXPORT_MAX_ROWS} premières lignes`]);

  await logAdminAction({
    adminEmail: context.user.email ?? '',
    eventType: 'admin_export',
    label: `Export CSV copropriétés — ${rows.length} ligne(s)`,
    metadata: { kind: 'coproprietes', rows: rows.length, filters },
  });

  return csvResponse('coproprietes', toCsv(
    ['Nom', 'Code postal', 'Ville', 'Syndic', 'E-mail syndic', 'Plan', 'Formule', 'Échéance', 'Lots', 'Copropriétaires', 'AG', 'Dépenses (€)', 'Incidents ouverts', 'Santé', 'Créée le'],
    lines,
  ));
}
