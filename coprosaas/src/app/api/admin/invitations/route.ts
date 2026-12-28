// DELETE /api/admin/invitations  { invitationId }
// Supprime une invitation (admin uniquement)
import { NextRequest, NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/admin-request';
import { logAdminAction } from '@/lib/user-event-log';
import { asTrimmedString, isSafeId, readJsonObject } from '@/lib/api-body';

export async function DELETE(request: NextRequest) {
  const context = await getRequestAdmin();
  if (!context) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
  }
  const { user: requester, admin } = context;

  const body = await readJsonObject(request);
  const invitationId = asTrimmedString(body?.invitationId);
  if (!isSafeId(invitationId)) {
    return NextResponse.json({ error: 'invitationId requis' }, { status: 400 });
  }

  const { error } = await admin
    .from('invitations')
    .delete()
    .eq('id', invitationId);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_invitation_deleted',
    label: `Invitation supprimée — ${invitationId}`,
    severity: 'warning',
    metadata: { invitationId },
  });
  return NextResponse.json({ success: true });
}
