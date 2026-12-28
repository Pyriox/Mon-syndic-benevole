// ============================================================
// Page Admin — Support tickets
// Server Component : charge la première page de tickets via createAdminClient()
// ============================================================
import AdminSupportShellLazy from './AdminSupportShellLazy';

import { requireAdminPage } from '@/lib/admin-page';
import { fetchSupportAdmins, loadAdminSupportView, parseSupportListParams } from '@/lib/admin-support';

export default async function AdminSupportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user, admin } = await requireAdminPage();

  const query = await searchParams;
  const params = parseSupportListParams((key) => (typeof query[key] === 'string' ? query[key] : undefined));

  const [view, admins] = await Promise.all([
    loadAdminSupportView(admin, params, user.id),
    fetchSupportAdmins(admin),
  ]);

  return <AdminSupportShellLazy initialView={view} initialParams={params} admins={admins} />;
}
