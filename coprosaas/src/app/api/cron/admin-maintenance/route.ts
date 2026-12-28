import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getCronAuthState } from '@/lib/cron-auth';
import { autoCloseStaleSupportTickets } from '@/lib/admin-support';
import { syncRecentEmailDeliveries } from '@/lib/email-sync';
import { purgeExpiredAccounts } from '@/lib/delete-account';
import { pushAdminAlert } from '@/lib/notification-center';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Cron quotidien — tâches de fond sorties du rendu des pages admin :
 * clôture des tickets support sans suite, rattrapage des statuts Resend et suppression
 * définitive des comptes dont le délai de réactivation est écoulé.
 */
export async function GET(req: NextRequest) {
  const cronAuth = getCronAuthState(req);
  if (!cronAuth.ok) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }

  const admin = createAdminClient();
  const support = await autoCloseStaleSupportTickets(admin);
  const emails = await syncRecentEmailDeliveries();
  const accounts = await purgeExpiredAccounts(admin).catch((error: Error) => {
    console.error('[admin-maintenance] Purge des comptes :', error.message);
    return { deleted: 0, failed: ['liste des comptes'] };
  });

  if (accounts.failed.length > 0) {
    await pushAdminAlert({
      title: 'Suppression de compte en échec',
      body: `Comptes à supprimer non traités : ${accounts.failed.join(', ')}`,
      href: '/admin/utilisateurs',
      severity: 'warning',
      metadata: { failed: accounts.failed },
    });
  }

  const failed = Boolean(support.error) || emails.errors.length > 0 || accounts.failed.length > 0;
  if (failed) {
    console.error('[admin-maintenance] Erreurs :', support.error, emails.errors, accounts.failed);
  }
  return NextResponse.json({ support, emails, accounts }, { status: failed ? 500 : 200 });
}
