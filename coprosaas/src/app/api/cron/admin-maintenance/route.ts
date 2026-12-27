import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getCronAuthState } from '@/lib/cron-auth';
import { autoCloseStaleSupportTickets } from '@/lib/admin-support';
import { syncRecentEmailDeliveries } from '@/lib/email-sync';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Cron quotidien — tâches de fond sorties du rendu des pages admin :
 * clôture des tickets support sans suite et rattrapage des statuts Resend.
 */
export async function GET(req: NextRequest) {
  const cronAuth = getCronAuthState(req);
  if (!cronAuth.ok) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }

  const support = await autoCloseStaleSupportTickets(createAdminClient());
  const emails = await syncRecentEmailDeliveries();

  const failed = Boolean(support.error) || emails.errors.length > 0;
  if (failed) {
    console.error('[admin-maintenance] Erreurs :', support.error, emails.errors);
  }
  return NextResponse.json({ support, emails }, { status: failed ? 500 : 200 });
}
