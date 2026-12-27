// ============================================================
// GET /api/support/messages?ticketId=xxx[&before=ISO]
// Messages d'un ticket, les plus récents d'abord chargés ; `before` remonte l'historique.
// Réservé à l'admin
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/admin-request';
import { isUuid } from '@/lib/api-body';
import { SUPPORT_MESSAGES_PAGE_SIZE, type SupportMessagesPage } from '@/lib/admin-support-types';

export async function GET(req: NextRequest) {
  const ctx = await getRequestAdmin();
  if (!ctx) {
    return NextResponse.json({ message: 'Non autorisé' }, { status: 403 });
  }

  const ticketId = req.nextUrl.searchParams.get('ticketId');
  if (!isUuid(ticketId)) {
    return NextResponse.json({ message: 'ticketId requis' }, { status: 400 });
  }
  const before = req.nextUrl.searchParams.get('before');
  if (before && Number.isNaN(Date.parse(before))) {
    return NextResponse.json({ message: 'before invalide' }, { status: 400 });
  }

  let query = ctx.admin
    .from('support_messages')
    .select('id, ticket_id, author, content, created_at, client_read')
    .eq('ticket_id', ticketId)
    .order('created_at', { ascending: false })
    .limit(SUPPORT_MESSAGES_PAGE_SIZE + 1);
  if (before) query = query.lt('created_at', before);

  const [messagesResult, notesResult] = await Promise.all([
    query,
    before
      ? Promise.resolve({ data: [], error: null })
      : ctx.admin
          .from('support_notes')
          .select('id, ticket_id, author_email, content, created_at')
          .eq('ticket_id', ticketId)
          .order('created_at', { ascending: false })
          .limit(100),
  ]);

  if (messagesResult.error || notesResult.error) {
    return NextResponse.json({ message: 'Erreur base de données' }, { status: 500 });
  }

  const rows = messagesResult.data ?? [];
  const body: SupportMessagesPage = {
    messages: rows.slice(0, SUPPORT_MESSAGES_PAGE_SIZE).reverse() as SupportMessagesPage['messages'],
    hasMore: rows.length > SUPPORT_MESSAGES_PAGE_SIZE,
    notes: [...(notesResult.data ?? [])].reverse() as SupportMessagesPage['notes'],
  };
  return NextResponse.json(body);
}
