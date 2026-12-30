import 'server-only';

import { Resend } from 'resend';
import { getSuppressedEmails } from '@/lib/email-suppression';
import { createAdminClient } from '@/lib/supabase/admin';

export type EmailDeliveryStatus =
  | 'queued'
  | 'sent'
  | 'delivered'
  | 'opened'
  | 'clicked'
  | 'bounced'
  | 'complained'
  | 'failed';

export type TrackEmailDeliveryInput = {
  providerMessageId?: string | null;
  templateKey: string;
  status: EmailDeliveryStatus;
  recipientEmail: string;
  recipientUserId?: string | null;
  coproprieteId?: string | null;
  agId?: string | null;
  appelDeFondsId?: string | null;
  subject?: string | null;
  legalEventType?: string | null;
  legalReference?: string | null;
  payload?: Record<string, unknown>;
  lastError?: string | null;
};

export type ResendSendResultLike = {
  data?: {
    id?: string | null;
  } | null;
  error?: {
    message?: string;
  } | null;
};

const RETRY_DELAY_MS = 6 * 60 * 60 * 1000;
const STATUS_PRIORITY: Record<EmailDeliveryStatus, number> = {
  queued: 0,
  sent: 1,
  delivered: 2,
  opened: 3,
  clicked: 4,
  bounced: 5,
  complained: 5,
  failed: 5,
};

function normalizeProviderMessageId(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.replace(/^<|>$/g, '');
}

function normalizeRecipientEmail(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const extracted = trimmed.match(/<([^>]+)>/)?.[1] ?? trimmed;
  const normalized = extracted.trim().toLowerCase();
  return normalized || null;
}

function pickPrimaryRecipient(to: string[] | null | undefined): string | null {
  if (!Array.isArray(to)) return null;

  for (const value of to) {
    if (typeof value !== 'string') continue;
    const normalized = normalizeRecipientEmail(value);
    if (normalized) return normalized;
  }

  return null;
}

function inferTemplateKeyFromSubject(subject: string | null | undefined): string {
  const normalized = subject?.trim().toLowerCase() ?? '';

  if (!normalized) return 'resend_import';
  if (normalized.includes('activez votre compte') || normalized.includes('confirmez votre adresse')) return 'signup_confirmation';
  if (normalized.includes('bienvenue sur mon syndic bénévole') || normalized.includes('votre compte est prêt') || normalized.includes('votre compte est pret')) return 'welcome';
  if (normalized.includes('mot de passe') || normalized.includes('réinitialis') || normalized.includes('reinitialis')) return 'password_reset';
  if (normalized.includes('invitation')) return 'invitation';

  return 'resend_import';
}

function buildImportedStatusTimestamps(status: EmailDeliveryStatus, occurredAt: string | null): Record<string, string | null> {
  const at = occurredAt ?? new Date().toISOString();

  return {
    sent_at: status === 'queued' ? null : at,
    delivered_at: status === 'delivered' || status === 'opened' || status === 'clicked' ? at : null,
    opened_at: status === 'opened' || status === 'clicked' ? at : null,
    clicked_at: status === 'clicked' ? at : null,
    bounced_at: status === 'bounced' ? at : null,
    complained_at: status === 'complained' ? at : null,
    failed_at: status === 'failed' ? at : null,
  };
}

type ResendListEmailLike = {
  id?: string | null;
  to?: string[] | null;
  subject?: string | null;
  created_at?: string | null;
  last_event?: string | null;
} & Record<string, unknown>;

function buildImportedProviderDelivery(email: ResendListEmailLike): Record<string, unknown> | null {
  const providerMessageId = normalizeProviderMessageId(email.id ?? null);
  const recipientEmail = pickPrimaryRecipient(email.to ?? null);

  if (!providerMessageId || !recipientEmail) return null;

  const status = mapProviderEventToStatus(email.last_event ?? '') ?? 'sent';
  const occurredAt = typeof email.created_at === 'string' && email.created_at.trim()
    ? email.created_at
    : new Date().toISOString();

  return {
    provider: 'resend',
    provider_message_id: providerMessageId,
    template_key: inferTemplateKeyFromSubject(email.subject ?? null),
    channel: 'email',
    status,
    recipient_email: recipientEmail,
    subject: email.subject ?? null,
    payload: compactProviderPayload(email),
    ...buildStatusUpdate(status),
    ...buildImportedStatusTimestamps(status, occurredAt),
    next_retry_at: null,
    created_at: occurredAt,
  };
}

// Le suivi ne garde que les métadonnées d'un envoi : jamais le contenu du message (HTML, texte, pièces jointes).
const PROVIDER_PAYLOAD_KEYS = ['id', 'email_id', 'from', 'to', 'cc', 'bcc', 'reply_to', 'subject', 'created_at', 'scheduled_at', 'last_event', 'bounce', 'failed'] as const;

export function compactProviderPayload(payload: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const compact: Record<string, unknown> = {};
  if (!payload) return compact;
  for (const key of PROVIDER_PAYLOAD_KEYS) {
    if (payload[key] !== undefined) compact[key] = payload[key];
  }
  return compact;
}

function buildStatusUpdate(status: EmailDeliveryStatus, lastError?: string | null, at?: string | null): Record<string, string | null> {
  const now = at && Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : new Date().toISOString();

  switch (status) {
    case 'sent':
      return {
        status,
        sent_at: now,
        delivered_at: null,
        opened_at: null,
        clicked_at: null,
        bounced_at: null,
        complained_at: null,
        failed_at: null,
        next_retry_at: null,
        last_error: null,
      };
    case 'delivered':
      return { status, delivered_at: now, next_retry_at: null, last_error: null };
    case 'opened':
      return { status, opened_at: now, next_retry_at: null, last_error: null };
    case 'clicked':
      return { status, clicked_at: now, next_retry_at: null, last_error: null };
    case 'bounced':
      // Un rebond n'est jamais relancé : renvoyer vers une adresse en rebond abîme la réputation d'expéditeur.
      return {
        status,
        bounced_at: now,
        next_retry_at: null,
        last_error: lastError ?? null,
      };
    case 'complained':
      return { status, complained_at: now, next_retry_at: null, last_error: lastError ?? null };
    case 'failed':
      return {
        status,
        failed_at: now,
        next_retry_at: new Date(Date.now() + RETRY_DELAY_MS).toISOString(),
        last_error: lastError ?? null,
      };
    case 'queued':
    default:
      return { status, last_error: lastError ?? null };
  }
}

function getProviderErrorMessage(payload: Record<string, unknown>, status: EmailDeliveryStatus): string | null {
  if (status === 'failed') {
    const failed = payload.failed;
    if (failed && typeof failed === 'object' && 'reason' in failed && typeof failed.reason === 'string') {
      return failed.reason;
    }
  }

  if (status === 'bounced') {
    const bounce = payload.bounce;
    if (bounce && typeof bounce === 'object' && 'message' in bounce && typeof bounce.message === 'string') {
      return bounce.message;
    }
  }

  if (status === 'complained') {
    return 'Provider complaint event';
  }

  return null;
}

export async function trackEmailDelivery(input: TrackEmailDeliveryInput): Promise<void> {
  const admin = createAdminClient();
  const normalizedEmail = input.recipientEmail.trim().toLowerCase();
  const normalizedProviderMessageId = normalizeProviderMessageId(input.providerMessageId ?? null);
  if (!normalizedEmail) return;

  const row = {
    provider_message_id: normalizedProviderMessageId,
    template_key: input.templateKey,
    status: input.status,
    recipient_email: normalizedEmail,
    recipient_user_id: input.recipientUserId ?? null,
    copropriete_id: input.coproprieteId ?? null,
    ag_id: input.agId ?? null,
    appel_de_fonds_id: input.appelDeFondsId ?? null,
    subject: input.subject ?? null,
    legal_event_type: input.legalEventType ?? null,
    legal_reference: input.legalReference ?? null,
    payload: input.payload ?? {},
    ...buildStatusUpdate(input.status, input.lastError),
  };

  await admin.from('email_deliveries').insert(row);
}

export async function trackResendSendResult(
  result: ResendSendResultLike,
  input: Omit<TrackEmailDeliveryInput, 'status' | 'providerMessageId' | 'lastError'>,
): Promise<{ ok: boolean; errorMessage: string | null }> {
  const errorMessage = result.error?.message ?? null;

  if (errorMessage) {
    await trackEmailDelivery({
      ...input,
      status: 'failed',
      lastError: errorMessage,
    });

    return { ok: false, errorMessage };
  }

  await trackEmailDelivery({
    ...input,
    providerMessageId: normalizeProviderMessageId(result.data?.id ?? null),
    status: 'sent',
  });

  return { ok: true, errorMessage: null };
}

export function mapProviderEventToStatus(providerEvent: string): EmailDeliveryStatus | null {
  const normalizedEvent = providerEvent.toLowerCase();
  if (normalizedEvent.includes('delivered')) return 'delivered';
  if (normalizedEvent.includes('opened') || normalizedEvent.includes('open')) return 'opened';
  if (normalizedEvent.includes('clicked') || normalizedEvent.includes('click')) return 'clicked';
  if (normalizedEvent.includes('bounced') || normalizedEvent.includes('bounce')) return 'bounced';
  if (normalizedEvent.includes('cancel') || normalizedEvent.includes('suppress')) return 'bounced';
  if (normalizedEvent.includes('complained') || normalizedEvent.includes('complaint')) return 'complained';
  if (normalizedEvent.includes('failed') || normalizedEvent.includes('fail')) return 'failed';
  if (normalizedEvent.includes('sent')) return 'sent';
  if (normalizedEvent.includes('queued') || normalizedEvent.includes('scheduled')) return 'queued';
  return null;
}

function shouldRefreshFromProvider(status: EmailDeliveryStatus): boolean {
  return status !== 'failed' && status !== 'bounced' && status !== 'complained';
}

function shouldApplyProviderStatus(currentStatus: EmailDeliveryStatus, nextStatus: EmailDeliveryStatus): boolean {
  if (currentStatus === nextStatus) return false;
  if (nextStatus === 'failed' || nextStatus === 'bounced' || nextStatus === 'complained') return true;
  return STATUS_PRIORITY[nextStatus] >= STATUS_PRIORITY[currentStatus];
}

export type EmailDeliverySyncCandidate = {
  id: string;
  providerMessageId: string | null;
  status: EmailDeliveryStatus;
};

// Un « ouvert » ou « livré » prouve les étapes précédentes : on renseigne leurs dates si elles manquent.
const IMPLIED_TIMESTAMP_COLUMNS: Partial<Record<EmailDeliveryStatus, string[]>> = {
  delivered: ['sent_at'],
  opened: ['sent_at', 'delivered_at'],
  clicked: ['sent_at', 'delivered_at'],
};

const EVENT_TIMESTAMP_COLUMN: Partial<Record<EmailDeliveryStatus, string>> = {
  sent: 'sent_at',
  delivered: 'delivered_at',
  opened: 'opened_at',
  clicked: 'clicked_at',
};

async function fillImpliedTimestamps(
  admin: ReturnType<typeof createAdminClient>,
  deliveryId: string,
  status: EmailDeliveryStatus,
  at?: string | null,
): Promise<void> {
  const when = at && Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : new Date().toISOString();
  for (const column of IMPLIED_TIMESTAMP_COLUMNS[status] ?? []) {
    await admin.from('email_deliveries').update({ [column]: when }).eq('id', deliveryId).is(column, null);
  }
}

// Resend limite le débit de l'API : on interroge les envois par petits lots espacés.
const SYNC_BATCH_SIZE = 2;
const SYNC_BATCH_PAUSE_MS = 1_000;

export async function syncEmailDeliveriesWithResend(
  rows: EmailDeliverySyncCandidate[],
): Promise<{ updated: number; failed: number }> {
  const summary = { updated: 0, failed: 0 };
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey || rows.length === 0) return summary;

  const resend = new Resend(apiKey);
  const admin = createAdminClient();
  const seenProviderIds = new Set<string>();

  const candidates = rows.filter((row) => {
    const providerMessageId = normalizeProviderMessageId(row.providerMessageId);
    if (!providerMessageId || seenProviderIds.has(providerMessageId)) return false;
    if (!shouldRefreshFromProvider(row.status)) return false;
    seenProviderIds.add(providerMessageId);
    return true;
  });

  const refresh = async (row: EmailDeliverySyncCandidate) => {
    const providerMessageId = normalizeProviderMessageId(row.providerMessageId);
    if (!providerMessageId) return;

    // Mise à jour de `updated_at` même sans changement : la file de rattrapage tourne ainsi sur tous les envois.
    const markChecked = async () => {
      await admin.from('email_deliveries').update({ updated_at: new Date().toISOString() }).eq('id', row.id);
    };

    const result = await resend.emails.get(providerMessageId);
    if (result.error) {
      summary.failed += 1;
      await markChecked();
      return;
    }

    const nextStatus = mapProviderEventToStatus(result.data?.last_event ?? '');
    if (!nextStatus || !shouldApplyProviderStatus(row.status, nextStatus)) {
      await markChecked();
      return;
    }

    const { error } = await admin.from('email_deliveries').update({
      ...buildStatusUpdate(nextStatus),
      ...(result.data?.subject ? { subject: result.data.subject } : {}),
      payload: compactProviderPayload(result.data as unknown as Record<string, unknown> | null),
    }).eq('id', row.id);
    if (error) {
      summary.failed += 1;
      return;
    }
    await fillImpliedTimestamps(admin, row.id, nextStatus);
    summary.updated += 1;
  };

  for (let index = 0; index < candidates.length; index += SYNC_BATCH_SIZE) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, SYNC_BATCH_PAUSE_MS));
    const results = await Promise.allSettled(candidates.slice(index, index + SYNC_BATCH_SIZE).map(refresh));
    summary.failed += results.filter((result) => result.status === 'rejected').length;
  }

  return summary;
}

export async function backfillEmailDeliveriesFromResend(options: {
  limit?: number;
} = {}): Promise<number> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return 0;

  const resend = new Resend(apiKey);
  const admin = createAdminClient();
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 100);

  const result = await resend.emails.list({ limit });
  if (result.error) {
    throw new Error(`resend.emails.list : ${result.error.message}`);
  }

  const providerEmails = result.data?.data ?? [];
  if (providerEmails.length === 0) return 0;

  const providerIds = providerEmails
    .map((email) => normalizeProviderMessageId(email.id ?? null))
    .filter((value): value is string => Boolean(value));

  if (providerIds.length === 0) return 0;

  const { data: existingRows } = await admin
    .from('email_deliveries')
    .select('provider_message_id')
    .in('provider_message_id', providerIds);

  const existingIds = new Set(
    (existingRows ?? [])
      .map((row) => normalizeProviderMessageId((row as { provider_message_id?: string | null }).provider_message_id ?? null))
      .filter((value): value is string => Boolean(value))
  );

  const rowsToInsert = providerEmails
    .map((email) => buildImportedProviderDelivery(email as ResendListEmailLike))
    .filter((row): row is Record<string, unknown> => {
      if (!row) return false;
      const providerMessageId = typeof row.provider_message_id === 'string' ? row.provider_message_id : null;
      if (!providerMessageId) return false;
      return !existingIds.has(providerMessageId);
    });

  if (rowsToInsert.length === 0) return 0;

  const { error } = await admin
    .from('email_deliveries')
    .upsert(rowsToInsert, { onConflict: 'provider_message_id', ignoreDuplicates: true });

  if (error) {
    throw new Error(`Import des e-mails Resend : ${error.message}`);
  }

  return rowsToInsert.length;
}

export async function applyProviderEvent(params: {
  providerMessageId: string;
  providerEvent: string;
  /** Identifiant unique de l'événement (en-tête `svix-id`), pour ignorer un rejeu. */
  eventId?: string | null;
  payload: Record<string, unknown>;
  recipientEmail?: string | null;
  subject?: string | null;
  createdAt?: string | null;
}): Promise<{
  delivery: {
    id: string;
    recipient_email: string;
    copropriete_id: string | null;
    ag_id: string | null;
    template_key: string;
    status: string;
  } | null;
  newStatus: EmailDeliveryStatus | null;
  /** Faux pour un rejeu, un événement tardif ou sans effet sur le statut. */
  applied: boolean;
}> {
  const newStatus = mapProviderEventToStatus(params.providerEvent);
  if (!newStatus) {
    return { delivery: null, newStatus: null, applied: false };
  }

  const normalizedProviderMessageId = normalizeProviderMessageId(params.providerMessageId);
  if (!normalizedProviderMessageId) {
    return { delivery: null, newStatus, applied: false };
  }

  const admin = createAdminClient();
  let { data: delivery } = await admin
    .from('email_deliveries')
    .select('id, recipient_email, copropriete_id, ag_id, template_key, status, provider_message_id')
    .eq('provider_message_id', normalizedProviderMessageId)
    .maybeSingle();

  // Fallback: certains events peuvent arriver avec un id différent (ou des anciennes lignes sans provider_message_id)
  // On récupère alors la ligne la plus récente pour le même destinataire/sujet, puis on attache l'id provider.
  if (!delivery && params.recipientEmail) {
    const normalizedEmail = params.recipientEmail.trim().toLowerCase();
    if (normalizedEmail) {
      let fallback = admin
        .from('email_deliveries')
        .select('id, recipient_email, copropriete_id, ag_id, template_key, status, provider_message_id')
        .eq('recipient_email', normalizedEmail)
        .in('status', ['queued', 'sent', 'delivered', 'opened', 'clicked'])
        .order('created_at', { ascending: false })
        .limit(1);

      const normalizedSubject = params.subject?.trim();
      if (normalizedSubject) {
        fallback = fallback.eq('subject', normalizedSubject);
      }

      const { data: fallbackDelivery } = await fallback.maybeSingle();
      delivery = fallbackDelivery;

      if (delivery && !delivery.provider_message_id) {
        await admin
          .from('email_deliveries')
          .update({ provider_message_id: normalizedProviderMessageId })
          .eq('id', delivery.id)
          .is('provider_message_id', null);
      }
    }
  }

  if (!delivery && params.recipientEmail) {
    const importedRow = buildImportedProviderDelivery({
      id: normalizedProviderMessageId,
      to: [params.recipientEmail],
      subject: params.subject ?? null,
      created_at: params.createdAt ?? null,
      last_event: params.providerEvent,
      ...(params.payload ?? {}),
    });

    if (importedRow) {
      await admin
        .from('email_deliveries')
        .upsert([importedRow], { onConflict: 'provider_message_id', ignoreDuplicates: true });

      const { data: importedDelivery } = await admin
        .from('email_deliveries')
        .select('id, recipient_email, copropriete_id, ag_id, template_key, status, provider_message_id')
        .eq('provider_message_id', normalizedProviderMessageId)
        .maybeSingle();

      delivery = importedDelivery;
    }
  }

  if (!delivery) {
    return { delivery: null, newStatus, applied: false };
  }

  if (params.eventId) {
    const { data: inserted, error } = await admin
      .from('email_delivery_events')
      .upsert(
        { delivery_id: delivery.id, provider_event: params.providerEvent, provider_event_id: params.eventId, payload: params.payload },
        { onConflict: 'provider_event_id', ignoreDuplicates: true },
      )
      .select('id');
    // Événement déjà traité (rejeu du webhook) : rien à refaire, pas de seconde alerte.
    if (!error && (inserted ?? []).length === 0) return { delivery, newStatus, applied: false };
    if (error) {
      await admin.from('email_delivery_events').insert({
        delivery_id: delivery.id,
        provider_event: params.providerEvent,
        payload: params.payload,
      });
    }
  } else {
    await admin.from('email_delivery_events').insert({
      delivery_id: delivery.id,
      provider_event: params.providerEvent,
      payload: params.payload,
    });
  }

  const currentStatus = delivery.status as EmailDeliveryStatus;
  if (!shouldApplyProviderStatus(currentStatus, newStatus)) {
    // Événement tardif ou répété : le statut ne régresse pas, on complète seulement la date de l'étape.
    const column = EVENT_TIMESTAMP_COLUMN[newStatus];
    if (column && newStatus !== currentStatus) {
      const when = params.createdAt && Number.isFinite(Date.parse(params.createdAt)) ? new Date(params.createdAt).toISOString() : new Date().toISOString();
      await admin.from('email_deliveries').update({ [column]: when }).eq('id', delivery.id).is(column, null);
    }
    return { delivery, newStatus, applied: false };
  }

  await admin
    .from('email_deliveries')
    .update(buildStatusUpdate(newStatus, getProviderErrorMessage(params.payload, newStatus), params.createdAt))
    .eq('id', delivery.id);
  await fillImpliedTimestamps(admin, delivery.id, newStatus, params.createdAt);

  return {
    delivery,
    newStatus,
    applied: true,
  };
}

/**
 * Vérifie si un email est bloqué (rebond définitif ou blocage admin).
 * Retourne true si l'email ne doit pas recevoir de messages automatiques.
 */
export async function isEmailBounced(email: string): Promise<boolean> {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail) return false;

  return (await getSuppressedEmails([normalizedEmail])).has(normalizedEmail);
}

