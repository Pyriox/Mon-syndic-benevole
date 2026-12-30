// GET /api/admin/export/emails — CSV des envois suivis, avec les filtres de /admin/emails.
import { NextRequest, NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/admin-request';
import { applyAdminEmailFilters, parseAdminEmailsFilters } from '@/lib/admin-list-filters';
import { emailStatusLabel, emailTemplateLabel } from '@/lib/admin-email-labels';
import { collectExportRows, csvDate, csvResponse, EXPORT_MAX_ROWS, toCsv } from '@/lib/csv';
import type { EmailDeliveryStatus } from '@/lib/email-delivery';
import { logAdminAction } from '@/lib/user-event-log';

export const maxDuration = 60;

type Row = {
  created_at: string;
  status: EmailDeliveryStatus;
  template_key: string;
  recipient_email: string;
  subject: string | null;
  legal_reference: string | null;
  last_error: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  opened_at: string | null;
  acknowledged_at: string | null;
};

// Typée `string` : évite l'analyse de la liste de colonnes par les types du client Supabase.
const EXPORT_COLUMNS: string = 'created_at, status, template_key, recipient_email, subject, legal_reference, last_error, sent_at, delivered_at, opened_at, acknowledged_at';

export async function GET(request: NextRequest) {
  const context = await getRequestAdmin();
  if (!context) return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });

  const filters = parseAdminEmailsFilters((key) => request.nextUrl.searchParams.get(key));

  const { rows, truncated, error } = await collectExportRows<Row>(1000, async (limit, offset) => {
    const query = applyAdminEmailFilters(
      context.admin
        .from('email_deliveries')
        .select(EXPORT_COLUMNS),
      filters,
    )
      .order('created_at', { ascending: filters.sort === 'asc' })
      .order('id')
      .range(offset, offset + limit - 1);
    const result = await query;
    return { rows: (result.data ?? null) as Row[] | null, error: result.error?.message ?? null };
  });
  if (error) return NextResponse.json({ error: 'Export impossible' }, { status: 500 });

  const lines = rows.map((row) => [
    csvDate(row.created_at),
    emailStatusLabel(row.status),
    emailTemplateLabel(row.template_key),
    row.recipient_email,
    row.subject,
    row.legal_reference,
    row.last_error,
    csvDate(row.sent_at),
    csvDate(row.delivered_at),
    csvDate(row.opened_at),
    csvDate(row.acknowledged_at),
  ]);
  if (truncated) lines.push([`Export tronqué aux ${EXPORT_MAX_ROWS} premières lignes`]);

  await logAdminAction({
    adminEmail: context.user.email ?? '',
    eventType: 'admin_export',
    label: `Export CSV e-mails — ${rows.length} ligne(s)`,
    metadata: { kind: 'emails', rows: rows.length, filters },
  });

  return csvResponse('emails', toCsv(
    ['Créé le', 'Statut', 'Type', 'Destinataire', 'Sujet', 'Référence', 'Erreur', 'Envoyé le', 'Livré le', 'Ouvert le', 'Traité le'],
    lines,
  ));
}
