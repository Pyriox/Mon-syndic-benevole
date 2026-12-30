import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';
import { applyProviderEvent } from '@/lib/email-delivery';
import { suppressEmail } from '@/lib/email-suppression';
import { pushAdminAlert } from '@/lib/notification-center';

const resend = new Resend(process.env.RESEND_API_KEY);

export const runtime = 'nodejs';

type ResendEmailWebhook = {
  type: string;
  created_at: string;
  data?: {
    email_id?: string;
    id?: string;
    email?: { id?: string };
    to?: string[];
    to_email?: string;
    subject?: string;
    bounce?: { message?: string; type?: string };
    failed?: { reason?: string };
  } & Record<string, unknown>;
};

function extractProviderMessageId(event: ResendEmailWebhook): string | null {
  const data = event.data;
  const raw = data?.email_id
    ?? data?.id
    ?? (typeof data?.email === 'object' && data.email && 'id' in data.email ? data.email.id : undefined);

  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.replace(/^<|>$/g, '');
}

function extractRecipientEmail(event: ResendEmailWebhook): string | null {
  const to = event.data?.to;
  if (Array.isArray(to) && to.length > 0 && typeof to[0] === 'string') {
    const first = to[0].trim().toLowerCase();
    if (first) return first;
  }

  if (typeof event.data?.to_email === 'string') {
    const value = event.data.to_email.trim().toLowerCase();
    if (value) return value;
  }

  return null;
}

function isAlertStatus(status: string | null): status is 'failed' | 'bounced' | 'complained' {
  return status === 'failed' || status === 'bounced' || status === 'complained';
}

function isHardBounce(event: ResendEmailWebhook): boolean {
  if (event.type.toLowerCase().includes('suppress')) return true;
  const type = event.data?.bounce?.type;
  return typeof type === 'string' && type.toLowerCase() === 'permanent';
}

function buildAlertBody(event: ResendEmailWebhook): string {
  const recipient = event.data?.to?.join(', ') ?? 'destinataire inconnu';
  const reason = typeof event.data?.failed?.reason === 'string'
    ? event.data.failed.reason
    : typeof event.data?.bounce?.message === 'string'
      ? event.data.bounce.message
      : event.type;
  return `${recipient} · ${reason}`;
}

export async function POST(req: NextRequest) {
  const webhookSecret = process.env.RESEND_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return NextResponse.json({ message: 'Webhook secret manquant' }, { status: 500 });
  }

  const payload = await req.text();
  const svixId = req.headers.get('svix-id');
  const svixTimestamp = req.headers.get('svix-timestamp');
  const svixSignature = req.headers.get('svix-signature');

  if (!svixId || !svixTimestamp || !svixSignature) {
    return NextResponse.json({ message: 'Signature webhook manquante' }, { status: 400 });
  }

  let event: ResendEmailWebhook;
  try {
    event = resend.webhooks.verify({
      payload,
      webhookSecret,
      headers: {
        id: svixId,
        timestamp: svixTimestamp,
        signature: svixSignature,
      },
    }) as unknown as ResendEmailWebhook;
  } catch (error) {
    console.error('[resend/webhook] verify error:', error);
    return NextResponse.json({ message: 'Signature invalide' }, { status: 400 });
  }

  const providerMessageId = extractProviderMessageId(event);
  if (!providerMessageId) {
    return NextResponse.json({ ok: true, ignored: true, reason: 'missing_email_id' });
  }

  const { delivery, newStatus, applied } = await applyProviderEvent({
    providerMessageId,
    providerEvent: event.type,
    eventId: svixId,
    payload: (event.data ?? {}) as Record<string, unknown>,
    recipientEmail: extractRecipientEmail(event),
    subject: typeof event.data?.subject === 'string' ? event.data.subject : null,
    createdAt: event.created_at,
  });

  if (!delivery) {
    console.warn('[resend/webhook] événement sans envoi correspondant :', event.type, providerMessageId);
  }

  if (delivery && applied && isAlertStatus(newStatus)) {
    await pushAdminAlert({
      title: `Email ${newStatus}`,
      body: buildAlertBody(event),
      href: `/admin/emails/${delivery.id}`,
      severity: newStatus === 'complained' ? 'warning' : 'danger',
      metadata: {
        deliveryId: delivery.id,
        templateKey: delivery.template_key,
        recipientEmail: delivery.recipient_email,
        providerMessageId,
        providerEvent: event.type,
      },
    }).catch((error) => {
      console.error('[resend/webhook] admin alert error:', error);
    });
  }

  // Rebond définitif → l'adresse est bloquée pour les envois automatiques. Un rebond temporaire
  // (boîte pleine…) reste visible dans le suivi sans bloquer l'adresse.
  if (applied && newStatus === 'bounced' && isHardBounce(event)) {
    const bouncedEmail = extractRecipientEmail(event);
    if (bouncedEmail) {
      await suppressEmail({ email: bouncedEmail, source: 'webhook', reason: buildAlertBody(event) }).catch((error) => {
        console.error('[resend/webhook] suppression error:', error);
      });
    }
  }

  return NextResponse.json({ ok: true, matched: Boolean(delivery), status: newStatus });
}