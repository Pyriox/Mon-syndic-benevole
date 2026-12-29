// GET /api/admin/export/paiements — CSV de tous les paiements Stripe, remboursements compris.
import { NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/admin-request';
import { selectAll } from '@/lib/admin-query';
import { describeCharge } from '@/lib/admin-stripe-charges';
import { csvDate, csvResponse, EXPORT_MAX_ROWS, toCsv } from '@/lib/csv';
import { stripe } from '@/lib/stripe';
import { logAdminAction } from '@/lib/user-event-log';

export const maxDuration = 60;

export async function GET() {
  const context = await getRequestAdmin();
  if (!context) return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });

  const [charges, copros] = await Promise.all([
    stripe.charges.list({ limit: 100 }).autoPagingToArray({ limit: EXPORT_MAX_ROWS }).catch((error) => {
      console.error('[export/paiements] Stripe indisponible :', error);
      return null;
    }),
    selectAll<{ nom: string; stripe_customer_id: string | null }>((from, to) =>
      context.admin.from('coproprietes').select('nom, stripe_customer_id').order('id').range(from, to)),
  ]);
  // Un export comptable partiel serait pris pour complet : on préfère échouer.
  if (!charges || copros.error) return NextResponse.json({ error: 'Export impossible' }, { status: 500 });

  const names = new Map(copros.data.map((copro) => [copro.stripe_customer_id, copro.nom]));
  const lines = charges.map((charge) => {
    const amount = charge.amount / 100;
    const amountRefunded = charge.amount_refunded / 100;
    return [
      csvDate(new Date(charge.created * 1000).toISOString()),
      charge.id,
      typeof charge.customer === 'string' ? names.get(charge.customer) : undefined,
      charge.billing_details?.email,
      amount,
      amountRefunded,
      describeCharge({ status: charge.status, amount, amountRefunded, disputed: charge.disputed }).label,
      charge.description,
    ];
  });
  if (charges.length >= EXPORT_MAX_ROWS) lines.push([`Export tronqué aux ${EXPORT_MAX_ROWS} paiements les plus récents`]);

  await logAdminAction({
    adminEmail: context.user.email ?? '',
    eventType: 'admin_export',
    label: `Export CSV paiements — ${charges.length} ligne(s)`,
    metadata: { kind: 'paiements', rows: charges.length },
  });

  return csvResponse('paiements', toCsv(
    ['Date', 'Paiement Stripe', 'Copropriété', 'E-mail', 'Montant (€)', 'Remboursé (€)', 'Statut', 'Description'],
    lines,
  ));
}
