// ============================================================
// Page Admin — Support tickets
// Server Component : charge la première page de tickets via createAdminClient()
// ============================================================
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import AdminSupportShellLazy from './AdminSupportShellLazy';

import { isAdminUser } from '@/lib/admin-config';
import { fetchSupportAdmins, loadAdminSupportView, parseSupportListParams } from '@/lib/admin-support';

export default async function AdminSupportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Vérification admin
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !(await isAdminUser(user.id, supabase))) redirect('/login');

  const query = await searchParams;
  const params = parseSupportListParams((key) => (typeof query[key] === 'string' ? query[key] : undefined));
  const admin = createAdminClient();

  const [view, admins] = await Promise.all([
    loadAdminSupportView(admin, params, user.id),
    fetchSupportAdmins(admin),
  ]);

  return <AdminSupportShellLazy initialView={view} initialParams={params} admins={admins} />;
}
