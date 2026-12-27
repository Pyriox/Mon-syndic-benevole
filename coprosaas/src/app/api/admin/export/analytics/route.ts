// GET /api/admin/export/analytics?period=7|30|90 — comparaison de la période à la précédente.
import { NextRequest, NextResponse } from 'next/server';
import { loadPeriodReport, loadSharedSets } from '@/app/admin/analytics/load';
import { parsePeriod, PERIOD_METRICS, periodVariation } from '@/app/admin/analytics/period';
import { getRequestAdmin } from '@/lib/admin-request';
import { csvResponse, toCsv } from '@/lib/csv';
import { logAdminAction } from '@/lib/user-event-log';

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const context = await getRequestAdmin();
  if (!context) return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });

  const days = parsePeriod(request.nextUrl.searchParams.get('period'));
  const { report, hasError } = await loadPeriodReport(context.admin, days, Date.now(), loadSharedSets(context.admin));
  if (hasError) return NextResponse.json({ error: 'Export impossible' }, { status: 500 });

  await logAdminAction({
    adminEmail: context.user.email ?? '',
    eventType: 'admin_export',
    label: `Export CSV analytics — ${days} jours`,
    metadata: { kind: 'analytics', days },
  });

  return csvResponse(`analytics-${days}j`, toCsv(
    ['Indicateur', `${days} derniers jours`, `${days} jours précédents`, 'Variation (%)'],
    PERIOD_METRICS.map(({ key, label }) => [
      label,
      report.current[key],
      report.previous[key],
      periodVariation(report.current[key], report.previous[key]),
    ]),
  ));
}
