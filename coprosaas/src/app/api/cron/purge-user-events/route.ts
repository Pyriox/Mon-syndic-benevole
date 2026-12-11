import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getCronAuthState } from '@/lib/cron-auth';

/**
 * Cron mensuel — applique les durées de conservation RGPD :
 * journaux d'activité (12 mois), audit admin (24 mois), facturation (10 ans),
 * e-mails (12 mois / 5 ans si probants), tickets support (24 mois),
 * sessions et notifications (12 mois).
 * Planifié le 1er de chaque mois à 2h00 UTC.
 */
export async function GET(req: NextRequest) {
  const cronAuth = getCronAuthState(req);
  if (!cronAuth.ok) {
    return NextResponse.json({ message: 'Unauthorized', ...cronAuth.debug }, { status: 401 });
  }

  const admin = createAdminClient();

  const [events, operational] = await Promise.all([
    admin.rpc('purge_old_activity_events'),
    admin.rpc('purge_expired_operational_data'),
  ]);

  if (events.error || operational.error) {
    const message = events.error?.message ?? operational.error?.message;
    console.error('[purge-user-events] Erreur:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }

  console.log(`[purge-user-events] ${events.data as number} événement(s) supprimé(s)`, operational.data);
  return NextResponse.json({ deleted: events.data, operational: operational.data });
}
