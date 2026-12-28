// Ce qu'un navigateur n'a pas le droit d'écrire dans le journal, qui sert aussi de piste d'audit.
import { RETAINED_BILLING_EVENT_TYPES } from '@/lib/erase-user-data';

const RESERVED_EVENT_TYPES = new Set<string>([
  ...RETAINED_BILLING_EVENT_TYPES,
  'account_confirmed',
  'account_erased',
  'account_deletion_requested',
  'account_deletion_cancelled',
  'user_registered',
]);

// Attribution et ciblage des actions : renseignés par le serveur uniquement.
const RESERVED_METADATA_KEYS = ['scope', 'impersonatedBy', 'targetUserId', 'targetEmail'];

export function isReservedEventType(eventType: string): boolean {
  const normalized = eventType.trim();
  return RESERVED_EVENT_TYPES.has(normalized) || normalized.startsWith('admin_');
}

export function sanitizeClientMetadata(metadata: unknown): Record<string, unknown> | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  return Object.fromEntries(Object.entries(metadata).filter(([key]) => !RESERVED_METADATA_KEYS.includes(key)));
}
