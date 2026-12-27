// GET /api/admin/export/emails — CSV des envois suivis, avec les filtres de /admin/emails.
import { NextRequest, NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/admin-request';
import { buildEmailSearchClause, emailStatusesFor, parseAdminEmailsFilters } from '@/lib/admin-list-filters';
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
};

export async function GET(request: NextRequest) {
  const context = await getRequestAdmin();
  if (!context) return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });

  const filters = parseAdminEmailsFilters((key) => request.nextUrl.searchParams.get(key));
  const statuses = emailStatusesFor(filters.status);
  const search = buildEmailSearchClause(filters.query);

  const { rows, truncated, error } = await collectExportRows<Row>(1000, async (limit, offset) => {
    let query = context.admin
      .from('email_deliveries')
      .select('created_at, status, template_key, recipient_email, subject, legal_reference, last_error')
      .order('created_at', { ascending: false })
      .order('id')
      .range(offset, offset + limit - 1);
    if (statuses) query = query.in('status', statuses);
    if (search) query = query.or(search);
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
  ]);
  if (truncated) lines.push([`Export tronqué aux ${EXPORT_MAX_ROWS} premières lignes`]);

  await logAdminAction({
    adminEmail: context.user.email ?? '',
    eventType: 'admin_export',
    label: `Export CSV e-mails — ${rows.length} ligne(s)`,
    metadata: { kind: 'emails', rows: rows.length, filters },
  });

  return csvResponse('emails', toCsv(
    ['Créé le', 'Statut', 'Type', 'Destinataire', 'Sujet', 'Référence', 'Erreur'],
    lines,
  ));
}
