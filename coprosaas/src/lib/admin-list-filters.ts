// Lecture des filtres d'URL des listes admin, partagée entre les pages et les exports CSV.
import type { EmailDeliveryStatus } from '@/lib/email-delivery';
import { USER_STATUS_FILTERS } from '@/lib/admin-users';

type Get = (key: string) => string | null | undefined;

const COPRO_PLANS = ['essai', 'actif', 'inactif', 'resilie', 'passe_du'];
const COPRO_SORTS = ['name', 'incidents', 'depenses', 'lots', 'members', 'renewal', 'created'];
/** Valeurs omises de l'URL : elles doivent être celles qu'applique `parseAdminCoprosFilters`. */
export const COPRO_LIST_DEFAULTS = { sort: 'status', order: 'desc', page: '1', orphaned: '0', no_lots: '0', no_members: '0' } as const;

export function parseAdminUsersFilters(get: Get) {
  const role = get('role');
  const verified = get('verified');
  const sort = get('sort');
  const status = get('status');
  return {
    search: (get('q') ?? '').trim().toLowerCase(),
    role: role === 'admin' || role === 'syndic' || role === 'membre' ? role : 'all',
    verified: verified === 'yes' || verified === 'no' ? verified : 'all',
    status: USER_STATUS_FILTERS.find((value) => value === status) ?? 'all',
    sort: sort === 'created' || sort === 'tickets' ? sort : 'last_active',
    order: get('order') === 'asc' ? 'asc' : 'desc',
  } as const;
}

export function parseAdminCoprosFilters(get: Get) {
  const plan = get('plan');
  const sort = get('sort');
  return {
    plan: plan && COPRO_PLANS.includes(plan) ? plan : '',
    search: (get('q') ?? '').trim().toLowerCase(),
    orphaned: get('orphaned') === '1',
    noLots: get('no_lots') === '1',
    noMembers: get('no_members') === '1',
    sort: sort && COPRO_SORTS.includes(sort) ? sort : COPRO_LIST_DEFAULTS.sort,
    order: get('order') === 'asc' ? ('asc' as const) : ('desc' as const),
  };
}

export const EMAIL_STATUSES: EmailDeliveryStatus[] = [
  'queued', 'sent', 'delivered', 'opened', 'clicked', 'bounced', 'complained', 'failed',
];
export const EMAIL_TROUBLE_STATUSES: EmailDeliveryStatus[] = ['failed', 'bounced', 'complained'];

/** `trouble` regroupe échecs, bounces et plaintes. */
export type EmailStatusFilter = EmailDeliveryStatus | 'trouble' | 'all';

export function parseAdminEmailsFilters(get: Get) {
  const status = get('status');
  const known = status === 'trouble' || EMAIL_STATUSES.includes(status as EmailDeliveryStatus);
  return {
    query: (get('q') ?? '').trim().slice(0, 200),
    status: (known ? status : 'all') as EmailStatusFilter,
  };
}

/** Statuts à filtrer en base, ou `null` pour ne pas filtrer. */
export function emailStatusesFor(filter: EmailStatusFilter): EmailDeliveryStatus[] | null {
  if (filter === 'all') return null;
  return filter === 'trouble' ? EMAIL_TROUBLE_STATUSES : [filter];
}

/** Clause PostgREST `or` de recherche ; les caractères de sa syntaxe sont retirés de la saisie. */
export function buildEmailSearchClause(query: string): string | null {
  const term = query.replace(/[,()"\\%*]/g, ' ').trim();
  if (!term) return null;
  return ['recipient_email', 'subject', 'template_key', 'legal_event_type', 'legal_reference', 'provider_message_id']
    .map((column) => `${column}.ilike.%${term}%`)
    .join(',');
}
