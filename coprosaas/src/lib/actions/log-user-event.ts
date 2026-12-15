'use server';

import { headers } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { rateLimit } from '@/lib/rate-limit';
import { RETAINED_BILLING_EVENT_TYPES } from '@/lib/erase-user-data';
import { insertUserEvent, type LogUserEventInput } from '@/lib/user-event-log';

// Ce fichier expose des Server Actions appelables depuis le navigateur : ne jamais
// y ajouter de helper acceptant une identité (e-mail, admin) fournie par le client.
// Les helpers serveur (logEventForEmail, logAdminAction) vivent dans '@/lib/user-event-log'.

const RESERVED_EVENT_TYPES = new Set<string>([
  ...RETAINED_BILLING_EVENT_TYPES,
  'account_confirmed',
  'account_erased',
  'user_registered',
]);

function isReservedEventType(eventType: string): boolean {
  const normalized = eventType.trim();
  return RESERVED_EVENT_TYPES.has(normalized) || normalized.startsWith('admin_');
}

/** Journalise un événement pour l'utilisateur connecté (identité lue depuis la session). */
export async function logCurrentUserEvent({
  eventType,
  label = '',
  severity = 'info',
  metadata,
  coproprieteId,
  sessionId,
}: Omit<LogUserEventInput, 'userId'>): Promise<void> {
  try {
    if (typeof eventType !== 'string' || isReservedEventType(eventType)) return;

    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user?.email) return;

    const { scope: _scope, ...safeMetadata } = metadata ?? {};
    void _scope;

    await insertUserEvent({
      email: user.email,
      eventType,
      label,
      severity,
      metadata: metadata ? safeMetadata : null,
      userId: user.id,
      coproprieteId: coproprieteId ?? null,
      sessionId: sessionId ?? null,
    });
  } catch {
    // Journal non bloquant
  }
}

const AUTH_ATTEMPT_EVENTS = {
  login_failed: { label: 'Échec de connexion (identifiants invalides)', severity: 'warning' },
  email_confirmation_resent: { label: 'Email de confirmation renvoyé', severity: 'info' },
  user_registered: { label: 'Inscription du compte', severity: 'info' },
} as const;

const REGISTRATION_EVENT_MAX_AGE_MS = 15 * 60_000;

/**
 * Événements émis avant authentification (échec de login, renvoi de confirmation,
 * inscription). Liste blanche stricte et limitation de débit : l'appelant est anonyme.
 * Une inscription n'est journalisée que pour un compte réellement créé il y a moins de 15 min.
 */
export async function logAuthAttemptEvent({ email, kind, userId }: {
  email: string;
  kind: keyof typeof AUTH_ATTEMPT_EVENTS;
  userId?: string | null;
}): Promise<void> {
  try {
    const definition = AUTH_ATTEMPT_EVENTS[kind];
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!definition || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) || normalizedEmail.length > 254) return;

    const requestHeaders = await headers();
    const ip = requestHeaders.get('x-forwarded-for')?.split(',')[0]?.trim() ?? requestHeaders.get('x-real-ip') ?? 'unknown';
    if (!await rateLimit(`auth-attempt-event:${ip}`, 20, 10 * 60_000)) return;
    if (!await rateLimit(`auth-attempt-event:${kind}:${normalizedEmail}`, 5, 10 * 60_000)) return;

    let verifiedUserId: string | null = null;
    if (kind === 'user_registered') {
      if (typeof userId !== 'string' || !userId) return;
      const { data } = await createAdminClient().auth.admin.getUserById(userId);
      const authUser = data?.user;
      const createdAt = authUser?.created_at ? new Date(authUser.created_at).getTime() : 0;
      if (!authUser || authUser.email?.toLowerCase() !== normalizedEmail || Date.now() - createdAt > REGISTRATION_EVENT_MAX_AGE_MS) return;
      verifiedUserId = authUser.id;
    }

    await insertUserEvent({
      email: normalizedEmail,
      eventType: kind,
      label: definition.label,
      severity: definition.severity,
      metadata: null,
      userId: verifiedUserId,
      coproprieteId: null,
      sessionId: null,
    });
  } catch {
    // Journal non bloquant
  }
}
