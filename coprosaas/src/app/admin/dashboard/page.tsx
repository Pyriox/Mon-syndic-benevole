// ============================================================
// Admin — Tableau de bord
// ============================================================
import { requireAdminPage } from '@/lib/admin-page';
import { loadAdminDashboard, parseFunnelPeriod } from '@/lib/admin-dashboard-data';
import DashboardView from './DashboardView';

export default async function AdminDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ periode?: string }>;
}) {
  const { admin } = await requireAdminPage();
  const period = parseFunnelPeriod((await searchParams).periode);
  const now = new Date();
  const data = await loadAdminDashboard(admin, { now, period });

  return <DashboardView data={data} period={period} now={now} />;
}
