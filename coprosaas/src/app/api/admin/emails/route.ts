// ============================================================
// API Admin — gestion des emails
// POST /api/admin/emails { action: 'retry', deliveryId }
//   → Rend un email_delivery en échec éligible à la relance des crons
// POST /api/admin/emails { action: 'sync' }
//   → Rattrape les statuts et les envois manquants depuis Resend
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isAdminUser } from '@/lib/admin-config';
import { logAdminAction } from '@/lib/user-event-log';
import { isRetryableEmailTemplate } from '@/lib/email-retry';
import { asTrimmedString, isUuid, readJsonObject } from '@/lib/api-body';
import { syncRecentEmailDeliveries } from '@/lib/email-sync';

export const maxDuration = 60;

async function checkAdmin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const admin = createAdminClient();
  return (await isAdminUser(user.id, admin)) ? user : null;
}

export async function POST(request: NextRequest) {
  const requester = await checkAdmin();
  if (!requester) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
  }

  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: 'Requête invalide' }, { status: 400 });
  }
  const action = asTrimmedString(body.action);
  const deliveryId = asTrimmedString(body.deliveryId);

  if (action === 'sync') {
    const result = await syncRecentEmailDeliveries();
    await logAdminAction({
      adminEmail: requester.email ?? '',
      eventType: 'admin_email_sync',
      label: `Synchronisation Resend — ${result.imported} importé(s), ${result.updated} mis à jour`,
      metadata: { ...result },
    });
    if (result.errors.length > 0) {
      return NextResponse.json({ error: result.errors.join(' ; '), ...result }, { status: 502 });
    }
    return NextResponse.json({ success: true, ...result });
  }
  if (action === 'retry') {
    if (!isUuid(deliveryId)) {
      return NextResponse.json({ error: 'deliveryId requis' }, { status: 400 });
    }

    const admin = createAdminClient();

    // Verify the delivery exists and is in a retryable state
    const { data: delivery, error: fetchError } = await admin
      .from('email_deliveries')
      .select('id, status, recipient_email, template_key')
      .eq('id', deliveryId)
      .maybeSingle();

    if (fetchError || !delivery) {
      return NextResponse.json({ error: 'Email introuvable' }, { status: 404 });
    }

    if (delivery.status !== 'failed') {
      return NextResponse.json({ error: `Statut non retryable : ${delivery.status}` }, { status: 400 });
    }

    if (!isRetryableEmailTemplate(delivery.template_key)) {
      return NextResponse.json({ error: 'Ce type d’e-mail ne peut pas être relancé automatiquement.' }, { status: 400 });
    }

    // Les crons relancent les échecs dont next_retry_at est échu et retry_count < 3 :
    // on garde le statut « failed » et on rend l'envoi éligible au prochain passage.
    const { data: updated, error: updateError } = await admin
      .from('email_deliveries')
      .update({
        retry_count: 0,
        next_retry_at: new Date().toISOString(),
      })
      .eq('id', deliveryId)
      .eq('status', 'failed')
      .select('id');

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }
    if (!updated?.length) {
      return NextResponse.json({ error: 'Le statut de cet e-mail a changé entre-temps.' }, { status: 409 });
    }

    await logAdminAction({
      adminEmail: requester.email ?? '',
      eventType: 'admin_email_retry',
      label: `Retry email — ${delivery.template_key ?? ''} → ${delivery.recipient_email ?? ''}`,
      metadata: { deliveryId, templateKey: delivery.template_key, recipient: delivery.recipient_email },
    });

    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: 'Action inconnue' }, { status: 400 });
}
