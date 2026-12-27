// ============================================================
// PATCH /api/support/status — Modifier le statut d'un ticket
// Réservé à l'admin
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

import { isAdminUser } from '@/lib/admin-config';
import { asTrimmedString, isUuid, readJsonObject } from '@/lib/api-body';
import { logAdminAction } from '@/lib/user-event-log';

export async function PATCH(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const admin = createAdminClient();
  if (!user || !(await isAdminUser(user.id, admin))) {
    return NextResponse.json({ message: 'Non autorisé' }, { status: 403 });
  }

  const body = await readJsonObject(req);
  if (!body) {
    return NextResponse.json({ message: 'Invalid JSON' }, { status: 400 });
  }

  const VALID = ['ouvert', 'en_cours', 'resolu'];
  const ticketId = asTrimmedString(body.ticketId);
  const status = asTrimmedString(body.status);

  if (!isUuid(ticketId) || !VALID.includes(status)) {
    return NextResponse.json({ message: 'Données invalides' }, { status: 422 });
  }

  const { error } = await admin
    .from('support_tickets')
    .update({ status })
    .eq('id', ticketId);

  if (error) {
    return NextResponse.json({ message: 'Erreur base de données' }, { status: 500 });
  }

  await logAdminAction({
    adminEmail: user.email ?? '',
    eventType: 'admin_support_status_changed',
    label: `Statut du ticket support modifié → ${status} — ${ticketId}`,
    metadata: { ticketId, status },
  });

  return NextResponse.json({ message: 'Statut mis à jour' });
}
