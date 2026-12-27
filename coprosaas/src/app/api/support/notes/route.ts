// ============================================================
// POST /api/support/notes  { ticketId, content }
// Ajoute une note interne : jamais visible ni envoyée au client. Réservé à l'admin.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/admin-request';
import { asTrimmedString, isUuid, readJsonObject } from '@/lib/api-body';
import { SUPPORT_NOTE_MAX_LENGTH } from '@/lib/admin-support-types';
import { logAdminAction } from '@/lib/user-event-log';

export async function POST(req: NextRequest) {
  const ctx = await getRequestAdmin();
  if (!ctx) {
    return NextResponse.json({ message: 'Non autorisé' }, { status: 403 });
  }

  const body = await readJsonObject(req);
  const ticketId = asTrimmedString(body?.ticketId);
  const content = asTrimmedString(body?.content);
  if (!isUuid(ticketId) || !content) {
    return NextResponse.json({ message: 'Champs manquants' }, { status: 422 });
  }
  if (content.length > SUPPORT_NOTE_MAX_LENGTH) {
    return NextResponse.json({ message: 'Note trop longue' }, { status: 422 });
  }

  const { error } = await ctx.admin.from('support_notes').insert({
    ticket_id: ticketId,
    author_id: ctx.user.id,
    author_email: ctx.user.email ?? '',
    content,
  });
  if (error) {
    // 23503 : ticket inexistant
    const status = error.code === '23503' ? 404 : 500;
    return NextResponse.json({ message: status === 404 ? 'Ticket introuvable' : 'Erreur base de données' }, { status });
  }

  await logAdminAction({
    adminEmail: ctx.user.email ?? '',
    eventType: 'admin_support_note_added',
    label: `Note interne ajoutée — ticket ${ticketId}`,
    metadata: { ticketId },
  });

  return NextResponse.json({ message: 'Note ajoutée' });
}
