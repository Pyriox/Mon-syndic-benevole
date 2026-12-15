// ============================================================
// PATCH /api/support/status — Modifier le statut d'un ticket
// Réservé à l'admin
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

import { isAdminUser } from '@/lib/admin-config';
import { logAdminAction } from '@/lib/user-event-log';

export async function PATCH(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const admin = createAdminClient();
  if (!user || !(await isAdminUser(user.id, admin))) {
    return NextResponse.json({ message: 'Non autorisé' }, { status: 403 });
  }

  let body: { ticketId?: string; status?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: 'Invalid JSON' }, { status: 400 });
  }

  const VALID = ['ouvert', 'en_cours', 'resolu'];
  const { ticketId, status } = body;

  if (!ticketId?.trim() || !status || !VALID.includes(status)) {
    return NextResponse.json({ message: 'Données invalides' }, { status: 422 });
  }

  const { error } = await admin
    .from('support_tickets')
    .update({ status })
    .eq('id', ticketId.trim());

  if (error) {
    return NextResponse.json({ message: 'Erreur base de données' }, { status: 500 });
  }

  void logAdminAction({
    adminEmail: user.email ?? '',
    eventType: 'admin_support_status_changed',
    label: `Statut du ticket support modifié → ${status} — ${ticketId.trim()}`,
    metadata: { ticketId: ticketId.trim(), status },
  });

  return NextResponse.json({ message: 'Statut mis à jour' });
}
