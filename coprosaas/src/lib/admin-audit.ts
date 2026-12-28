// Journal d'audit admin : actions d'administration et actions faites en session de support.
// Lecture partagée entre la page /admin/journal et son export CSV.
import { isUuid } from '@/lib/api-body';
import { findAdminAuthUserByEmail } from '@/lib/admin-auth-users';
import type { createAdminClient } from '@/lib/supabase/admin';

type AdminClient = ReturnType<typeof createAdminClient>;
type Get = (key: string) => string | null | undefined;

export const AUDIT_PERIODS = ['7', '30', '90', 'all'] as const;
export type AuditPeriod = (typeof AUDIT_PERIODS)[number];

export type AuditFilters = { admin: string; action: string; q: string; period: AuditPeriod };

/** Compte et copropriétés désignés par la recherche « cible ». */
export type AuditTarget = { userId: string | null; coproIds: string[] };

export type AuditRow = {
  id: string;
  event_type: string;
  label: string;
  severity: 'info' | 'warning' | 'error' | null;
  created_at: string;
  user_id: string | null;
  user_email: string;
  copropriete_id: string | null;
  metadata: Record<string, unknown> | null;
};

export type AuditEntry = {
  row: AuditRow;
  actor: string;
  targetUser: { id: string; email: string } | null;
  copro: { id: string; nom: string } | null;
  details: Record<string, unknown>;
};

export const AUDIT_COLUMNS = 'id, event_type, label, severity, created_at, user_id, user_email, copropriete_id, metadata';

// Retire les caractères de la syntaxe PostgREST `or`, qui permettraient d'ajouter des conditions.
const clean = (value: string) => value.replace(/[,()"\\%*]/g, ' ').replace(/\s+/g, ' ').trim();

export function parseAdminAuditFilters(get: Get): AuditFilters {
  const action = get('action') ?? '';
  const period = get('period') as AuditPeriod;
  return {
    admin: clean(get('admin') ?? '').toLowerCase().slice(0, 200),
    action: /^admin_[a-z_]+$/.test(action) ? action : '',
    q: clean(get('q') ?? '').slice(0, 200),
    period: AUDIT_PERIODS.includes(period) ? period : '30',
  };
}

export async function resolveAuditTarget(admin: AdminClient, q: string): Promise<AuditTarget> {
  if (q.includes('@')) {
    const user = await findAdminAuthUserByEmail(admin, q);
    return { userId: user?.id ?? null, coproIds: [] };
  }
  // Rien à résoudre : la recherche porte déjà sur l'identifiant.
  if (!q || isUuid(q)) return { userId: null, coproIds: [] };
  const { data } = await admin.from('coproprietes').select('id').ilike('nom', `%${q}%`).limit(50);
  return { userId: null, coproIds: (data ?? []).map((row) => row.id as string) };
}

/** Conditions `or` à appliquer l'une après l'autre : PostgREST les combine avec un ET. */
export function buildAuditClauses(filters: AuditFilters, target: AuditTarget): string[] {
  const clauses = [
    filters.admin
      ? `and(metadata->>scope.eq.admin,user_email.eq."${filters.admin}"),metadata->>impersonatedBy.eq."${filters.admin}"`
      : 'metadata->>scope.eq.admin,metadata->>impersonatedBy.not.is.null',
  ];

  const { q } = filters;
  if (q) {
    const matches = [
      `label.ilike.%${q}%`,
      `metadata->>targetEmail.ilike.%${q}%`,
      // En session de support, l'auteur enregistré est le compte visé.
      `and(metadata->>impersonatedBy.not.is.null,user_email.ilike.%${q}%)`,
    ];
    if (isUuid(q)) {
      matches.push(
        `copropriete_id.eq.${q}`,
        `metadata->>targetUserId.eq.${q}`,
        `metadata->>coproId.eq.${q}`,
        `metadata->>ticketId.eq.${q}`,
      );
    }
    if (target.userId) matches.push(`metadata->>targetUserId.eq.${target.userId}`);
    if (target.coproIds.length > 0) {
      const ids = target.coproIds.join(',');
      matches.push(`copropriete_id.in.(${ids})`, `metadata->>coproId.in.(${ids})`);
    }
    clauses.push(matches.join(','));
  }

  return clauses;
}

export function auditQuery(
  admin: AdminClient,
  filters: AuditFilters,
  target: AuditTarget,
  now: Date,
  columns: string = AUDIT_COLUMNS,
  options?: { count: 'exact'; head: true },
) {
  let query = admin.from('user_events').select(columns, options);
  for (const clause of buildAuditClauses(filters, target)) query = query.or(clause);
  if (filters.action) query = query.eq('event_type', filters.action);
  if (filters.period !== 'all') {
    query = query.gte('created_at', new Date(now.getTime() - Number(filters.period) * 86_400_000).toISOString());
  }
  return query;
}

function chunks<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

/** Ajoute à chaque ligne son auteur réel et le nom des comptes et copropriétés visés. */
export async function describeAuditRows(admin: AdminClient, rows: AuditRow[]): Promise<AuditEntry[]> {
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  const targetUserId = (row: AuditRow) => {
    const id = text(row.metadata?.targetUserId) || (row.metadata?.impersonatedBy ? row.user_id : null);
    return isUuid(id) ? id : null;
  };
  const coproId = (row: AuditRow) => {
    const id = row.copropriete_id ?? text(row.metadata?.coproId);
    return isUuid(id) ? id : null;
  };

  const emails = new Map<string, string>();
  const userIds = [...new Set(rows.map(targetUserId).filter((id): id is string => !!id))];
  for (const batch of chunks(userIds, 20)) {
    await Promise.all(batch.map(async (id) => {
      const { data } = await admin.auth.admin.getUserById(id);
      if (data?.user?.email) emails.set(id, data.user.email);
    }));
  }

  const coproNames = new Map<string, string>();
  const coproIds = [...new Set(rows.map(coproId).filter((id): id is string => !!id))];
  for (const batch of chunks(coproIds, 200)) {
    const { data } = await admin.from('coproprietes').select('id, nom').in('id', batch);
    for (const copro of data ?? []) coproNames.set(copro.id as string, copro.nom as string);
  }

  return rows.map((row) => {
    const details: Record<string, unknown> = { ...row.metadata };
    const impersonatedBy = text(details.impersonatedBy);
    delete details.scope;
    delete details.impersonatedBy;
    const userId = targetUserId(row);
    const copro = coproId(row);
    // Compte supprimé depuis : on garde ce que le journal en sait.
    const email = userId
      ? emails.get(userId) || text(details.targetEmail) || (impersonatedBy ? row.user_email : 'compte supprimé')
      : '';
    return {
      row,
      actor: impersonatedBy || row.user_email,
      targetUser: userId ? { id: userId, email } : null,
      copro: copro ? { id: copro, nom: coproNames.get(copro) ?? 'copropriété supprimée' } : null,
      details,
    };
  });
}
