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
export const EMAIL_PERIODS = ['7', '30', '90'] as const;

/** `trouble` regroupe les échecs, bounces et plaintes qui n'ont pas encore été marqués comme traités. */
export type EmailStatusFilter = EmailDeliveryStatus | 'trouble' | 'all';
export type EmailPeriodFilter = (typeof EMAIL_PERIODS)[number] | 'all';
export type AdminEmailsFilters = ReturnType<typeof parseAdminEmailsFilters>;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseAdminEmailsFilters(get: Get) {
  const status = get('status');
  const known = status === 'trouble' || EMAIL_STATUSES.includes(status as EmailDeliveryStatus);
  const period = get('period');
  const template = (get('template') ?? '').trim();
  const copro = (get('copro') ?? '').trim();
  const user = (get('user') ?? '').trim();
  return {
    query: (get('q') ?? '').trim().slice(0, 200),
    status: (known ? status : 'all') as EmailStatusFilter,
    template: /^[a-z0-9_]{1,80}$/.test(template) ? template : '',
    period: ((EMAIL_PERIODS as readonly string[]).includes(period ?? '') ? period : 'all') as EmailPeriodFilter,
    copro: UUID_PATTERN.test(copro) ? copro : '',
    user: UUID_PATTERN.test(user) ? user : '',
    sort: (get('sort') === 'asc' ? 'asc' : 'desc') as 'asc' | 'desc',
  };
}

/** Statuts à filtrer en base, ou `null` pour ne pas filtrer. */
export function emailStatusesFor(filter: EmailStatusFilter): EmailDeliveryStatus[] | null {
  if (filter === 'all') return null;
  return filter === 'trouble' ? EMAIL_TROUBLE_STATUSES : [filter];
}

type EmailFilterQuery = {
  in(column: string, values: string[]): EmailFilterQuery;
  or(filters: string): EmailFilterQuery;
  eq(column: string, value: string): EmailFilterQuery;
  gte(column: string, value: string): EmailFilterQuery;
  is(column: string, value: null): EmailFilterQuery;
};

/** Applique à une requête sur `email_deliveries` les filtres de la page, de l'export et des compteurs. */
export function applyAdminEmailFilters<Q>(query: Q, filters: AdminEmailsFilters, now = Date.now()): Q {
  let next = query as unknown as EmailFilterQuery;
  const statuses = emailStatusesFor(filters.status);
  if (statuses) next = next.in('status', statuses);
  if (filters.status === 'trouble') next = next.is('acknowledged_at', null);
  const search = buildEmailSearchClause(filters.query);
  if (search) next = next.or(search);
  if (filters.template) next = next.eq('template_key', filters.template);
  if (filters.copro) next = next.eq('copropriete_id', filters.copro);
  if (filters.user) next = next.eq('recipient_user_id', filters.user);
  if (filters.period !== 'all') next = next.gte('created_at', new Date(now - Number(filters.period) * 86_400_000).toISOString());
  return next as unknown as Q;
}

/** Clause PostgREST `or` de recherche ; les caractères de sa syntaxe sont retirés de la saisie. */
export function buildEmailSearchClause(query: string): string | null {
  const term = query.replace(/[,()"\\%*]/g, ' ').trim();
  if (!term) return null;
  return ['recipient_email', 'subject', 'template_key', 'legal_event_type', 'legal_reference', 'provider_message_id']
    .map((column) => `${column}.ilike.%${term}%`)
    .join(',');
}
