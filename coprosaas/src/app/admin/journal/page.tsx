// ============================================================
// Admin — Journal d'audit global
// ============================================================
import Link from 'next/link';
import { requireAdminPage } from '@/lib/admin-page';
import {
  AUDIT_PERIODS, auditQuery, describeAuditRows, parseAdminAuditFilters, resolveAuditTarget,
  type AuditRow,
} from '@/lib/admin-audit';
import { fetchSupportAdmins } from '@/lib/admin-support';
import AdminExportLink from '../AdminExportLink';
import AdminUserEventTimeline, { EVENT_META } from '../AdminUserEventTimeline';

const PAGE_SIZE = 25;
const PERIOD_LABELS = { '7': '7 jours', '30': '30 jours', '90': '90 jours', all: 'Tout' } as const;
const ACTION_OPTIONS = Object.entries(EVENT_META)
  .filter(([type]) => type.startsWith('admin_'))
  .sort(([, a], [, b]) => a.label.localeCompare(b.label, 'fr'));

const FIELD = 'w-full rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-sm text-gray-800';

export default async function AdminJournalPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { admin } = await requireAdminPage();
  const params = await searchParams;
  const get = (key: string) => (typeof params[key] === 'string' ? params[key] : undefined);
  const filters = parseAdminAuditFilters(get);
  const now = new Date();

  const [target, admins] = await Promise.all([resolveAuditTarget(admin, filters.q), fetchSupportAdmins(admin)]);
  const counted = await auditQuery(admin, filters, target, now, 'id', { count: 'exact', head: true });
  const total = counted.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.trunc(Number(get('page'))) || 1), totalPages);

  const { data, error } = await auditQuery(admin, filters, target, now)
    .order('created_at', { ascending: false })
    .order('id')
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  const entries = await describeAuditRows(admin, (data ?? []) as unknown as AuditRow[]);

  // Un ancien administrateur sélectionné reste proposé dans la liste.
  const adminEmails = admins.map((item) => item.email.toLowerCase());
  if (filters.admin && !adminEmails.includes(filters.admin)) adminEmails.push(filters.admin);

  const queryParams = {
    admin: filters.admin,
    action: filters.action,
    q: filters.q,
    period: filters.period === '30' ? '' : filters.period,
  };

  return (
    <div className="space-y-6 pb-16">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Journal d&apos;audit</h1>
          <p className="text-sm text-gray-500 mt-1">
            Actions d&apos;administration (conservées 24 mois) et actions faites en session de support.
          </p>
        </div>
        <AdminExportLink resource="audit" params={{ ...queryParams, period: filters.period }} />
      </div>

      {/* key : les champs reprennent les filtres de l'URL après une navigation (ex. « Réinitialiser ») */}
      <form key={JSON.stringify(filters)} action="/admin/journal" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.4fr_auto_auto] items-end">
        <label className="text-xs font-medium text-gray-600">
          Administrateur
          <select name="admin" defaultValue={filters.admin} className={FIELD}>
            <option value="">Tous</option>
            {adminEmails.map((email) => <option key={email} value={email}>{email}</option>)}
          </select>
        </label>
        <label className="text-xs font-medium text-gray-600">
          Action
          <select name="action" defaultValue={filters.action} className={FIELD}>
            <option value="">Toutes</option>
            {ACTION_OPTIONS.map(([type, meta]) => <option key={type} value={type}>{meta.label}</option>)}
          </select>
        </label>
        <label className="text-xs font-medium text-gray-600">
          Cible
          <input type="search" name="q" defaultValue={filters.q} placeholder="E-mail, copropriété ou identifiant" className={FIELD} />
        </label>
        <label className="text-xs font-medium text-gray-600">
          Période
          <select name="period" defaultValue={filters.period} className={FIELD}>
            {AUDIT_PERIODS.map((period) => <option key={period} value={period}>{PERIOD_LABELS[period]}</option>)}
          </select>
        </label>
        <div className="flex items-center gap-3">
          <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
            Filtrer
          </button>
          <Link href="/admin/journal" className="text-xs text-gray-500 hover:text-gray-800 hover:underline">Réinitialiser</Link>
        </div>
      </form>

      {(error || counted.error) && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          Impossible de charger le journal. Rechargez la page.
        </div>
      )}

      <div className="rounded-xl border border-gray-200 bg-white shadow-sm">
        <p className="border-b border-gray-100 px-4 py-2.5 text-xs text-gray-500">
          {total} événement{total > 1 ? 's' : ''}
        </p>
        <AdminUserEventTimeline
          events={entries.map(({ row, actor, targetUser, copro, details }) => ({
            ...row,
            actor,
            userContext: targetUser,
            coproprieteContext: copro,
            metadata: details,
          }))}
          currentPage={page}
          totalPages={totalPages}
          totalItems={total}
          basePath="/admin/journal"
          pageParamName="page"
          pageSize={PAGE_SIZE}
          queryParams={queryParams}
          emptyMessage="Aucune action pour ces filtres."
        />
      </div>
    </div>
  );
}
