// ============================================================
// PATCH /api/support/assign  { ticketId, adminId | null }
// Assigne (ou désassigne) un ticket à un administrateur. Réservé à l'admin.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/admin-request';
import { asTrimmedString, isUuid, readJsonObject } from '@/lib/api-body';
import { isAdminUser } from '@/lib/admin-config';
import { logAdminAction } from '@/lib/user-event-log';

export async function PATCH(req: NextRequest) {
  const ctx = await getRequestAdmin();
  if (!ctx) {
    return NextResponse.json({ message: 'Non autorisé' }, { status: 403 });
  }

  const body = await readJsonObject(req);
  const ticketId = asTrimmedString(body?.ticketId);
  const adminId = body?.adminId === null ? null : asTrimmedString(body?.adminId);
  if (!isUuid(ticketId) || (adminId !== null && !isUuid(adminId))) {
    return NextResponse.json({ message: 'Données invalides' }, { status: 422 });
  }
  if (adminId !== null && !(await isAdminUser(adminId, ctx.admin))) {
    return NextResponse.json({ message: 'Ce compte n’est pas administrateur' }, { status: 422 });
  }

  const { error } = adminId === null
    ? await ctx.admin.from('support_ticket_assignments').delete().eq('ticket_id', ticketId)
    : await ctx.admin.from('support_ticket_assignments').upsert(
        { ticket_id: ticketId, admin_id: adminId, assigned_at: new Date().toISOString() },
        { onConflict: 'ticket_id' },
      );
  if (error) {
    const status = error.code === '23503' ? 404 : 500;
    return NextResponse.json({ message: status === 404 ? 'Ticket introuvable' : 'Erreur base de données' }, { status });
  }

  await logAdminAction({
    adminEmail: ctx.user.email ?? '',
    eventType: 'admin_support_assigned',
    label: adminId ? `Ticket assigné — ${ticketId}` : `Ticket désassigné — ${ticketId}`,
    metadata: { ticketId, assigneeId: adminId },
  });

  return NextResponse.json({ message: 'Assignation mise à jour' });
}
