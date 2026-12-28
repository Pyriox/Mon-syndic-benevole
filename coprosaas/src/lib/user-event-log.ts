import 'server-only';

import { createAdminClient } from '@/lib/supabase/admin';
import { getSupportSession } from '@/lib/support-session';

// Écriture du journal d'événements réservée au code serveur : ce module ne doit
// jamais être un fichier 'use server', sinon ses exports deviendraient des
// endpoints appelables par n'importe quel client (journal d'audit falsifiable).

export type EventSeverity = 'info' | 'warning' | 'error';

/**
 * Format canonique d'un événement interne.
 *
 * - `eventType`  : identifiant snake_case unique par action métier
 * - `label`      : description humaine courte (affichée dans l'admin)
 * - `metadata`   : conteneur JSONB flexible pour toute donnée structurée
 * - `sessionId`  : UUID de la session d'utilisation (optionnel, côté client)
 * - `severity`   : 'info' par défaut, 'warning'/'error' pour les alertes
 */
export type LogUserEventInput = {
  eventType: string;
  label?: string;
  severity?: EventSeverity;
  metadata?: Record<string, unknown>;
  userId?: string | null;
  /** Copropriété associée à l'événement (pour les événements d'activité). */
  coproprieteId?: string | null;
  /** Session d'utilisation interne. Disponible via getCurrentSessionId() (client uniquement). */
  sessionId?: string | null;
};

type EventRow = {
  email: string;
  eventType: string;
  label: string;
  severity: EventSeverity;
  metadata: Record<string, unknown> | null;
  userId: string | null;
  coproprieteId: string | null;
  sessionId: string | null;
};

export async function insertUserEvent(row: EventRow): Promise<void> {
  try {
    const email = row.email.trim().toLowerCase();
    const eventType = row.eventType.trim();
    if (!email || !eventType) return;

    const admin = createAdminClient();
    // Action faite pendant une session de support : on garde la trace de l'admin qui l'a réalisée.
    const support = await getSupportSession().catch(() => null);
    await admin.from('user_events').insert({
      user_id: row.userId,
      user_email: email,
      event_type: eventType,
      label: row.label.trim(),
      severity: row.severity,
      metadata: support ? { ...(row.metadata ?? {}), impersonatedBy: support.adminEmail } : row.metadata,
      copropriete_id: row.coproprieteId,
      session_id: row.sessionId,
    });
  } catch {
    // Journal non bloquant
  }
}

/** Variante sans contexte auth (pour les routes API qui ont déjà l'email). */
export async function logEventForEmail({
  email,
  eventType,
  label = '',
  severity = 'info',
  metadata,
  userId,
  coproprieteId,
  sessionId,
}: LogUserEventInput & { email: string }): Promise<void> {
  await insertUserEvent({
    email,
    eventType,
    label,
    severity,
    metadata: metadata ?? null,
    userId: userId ?? null,
    coproprieteId: coproprieteId ?? null,
    sessionId: sessionId ?? null,
  });
}

/**
 * Variante dédiée aux actions admin sensibles.
 * `userId` désigne l'acteur ; le compte visé doit figurer dans `metadata.targetUserId`
 * (la fiche utilisateur y retrouve les actions qui le concernent).
 */
export async function logAdminAction({
  adminEmail,
  eventType,
  label = '',
  severity = 'info',
  metadata,
  userId,
  coproprieteId,
  sessionId,
}: LogUserEventInput & { adminEmail: string }): Promise<void> {
  await insertUserEvent({
    email: adminEmail,
    eventType,
    label,
    severity,
    metadata: { ...(metadata ?? {}), scope: 'admin' },
    userId: userId ?? null,
    coproprieteId: coproprieteId ?? null,
    sessionId: sessionId ?? null,
  });
}
