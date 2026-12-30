// ============================================================
// Page : Aide & Contact — le contexte utilisateur et les tickets sont chargés
// côté serveur (une seule vague de requêtes), l'interactivité est dans AideClient.
// ============================================================
import { createClient } from '@/lib/supabase/server';
import { requireCoproAccess } from '@/lib/supabase/require-copro-access';
import { isUuid } from '@/lib/api-body';
import AideClient, { type AideInitialData } from './AideClient';

export default async function AidePage({ searchParams }: { searchParams: Promise<{ ticket?: string }> }) {
  const { ticket } = await searchParams;
  const supabase = await createClient();
  const { user, role, selectedCoproId, copro } = await requireCoproAccess();

  const [{ data: profile }, { data: tickets }, { data: unreadMessages }] = await Promise.all([
    supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle(),
    supabase
      .from('support_tickets')
      .select('id, subject, status, created_at, updated_at')
      .order('updated_at', { ascending: false }),
    supabase
      .from('support_messages')
      .select('ticket_id')
      .eq('author', 'admin')
      .eq('client_read', false),
  ]);

  const initial: AideInitialData = {
    name: profile?.full_name ?? '',
    email: user.email ?? '',
    userRole: role,
    selectedCoproId,
    selectedCoproName: copro?.nom ?? '',
    tickets: (tickets ?? []) as AideInitialData['tickets'],
    unreadTicketIds: (unreadMessages ?? []).map((m) => m.ticket_id as string),
  };

  return <AideClient initial={initial} requestedTicketId={isUuid(ticket) ? ticket : null} />;
}
