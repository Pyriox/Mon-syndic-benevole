import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  MailCheck,
  Send,
  ShieldAlert,
  ShieldOff,
} from 'lucide-react';

import AdminPagination from '../AdminPagination';
import AdminEmailActionButton from '../AdminEmailActionButton';
import AdminEmailRetryButton from '../AdminEmailRetryButton';
import AdminEmailSyncButton from '../AdminEmailSyncButton';
import AdminExportLink from '../AdminExportLink';
import { BulkActionBar, BulkCheckbox, BulkSelectionProvider } from '../AdminBulkSelection';
import { isRetryableEmailTemplate } from '@/lib/email-retry';
import AdminSearch from '../AdminSearch';
import AdminStatCard from '../AdminStatCard';
import { requireAdminPage } from '@/lib/admin-page';
import {
  emailStatusLabel as statusLabel,
  emailTemplateCategory,
  emailTemplateLabel as templateLabel,
} from '@/lib/admin-email-labels';
import { computeEmailStats, formatPercent, type EmailStatsRow } from '@/lib/admin-email-stats';
import {
  applyAdminEmailFilters,
  EMAIL_STATUSES,
  EMAIL_TROUBLE_STATUSES,
  parseAdminEmailsFilters,
  type EmailStatusFilter,
} from '@/lib/admin-list-filters';
import { buildAdminListHref } from '@/lib/admin-list-params';
import { type EmailDeliveryStatus } from '@/lib/email-delivery';
import { formatDateTime } from '@/lib/utils';

type EmailDeliveryRow = {
  id: string;
  provider_message_id: string | null;
  template_key: string;
  status: EmailDeliveryStatus;
  recipient_email: string;
  recipient_user_id: string | null;
  copropriete_id: string | null;
  ag_id: string | null;
  subject: string | null;
  legal_event_type: string | null;
  legal_reference: string | null;
  created_at: string;
  sent_at: string | null;
  delivered_at: string | null;
  opened_at: string | null;
  clicked_at: string | null;
  failed_at: string | null;
  bounced_at: string | null;
  complained_at: string | null;
  last_error: string | null;
  next_retry_at: string | null;
  acknowledged_at: string | null;
};

type IncidentSummaryRow = {
  id: string;
  status: EmailDeliveryStatus;
  recipient_email: string;
  subject: string | null;
  template_key: string;
  last_error: string | null;
  created_at: string;
};

type CoproLookupRow = {
  id: string;
  nom: string | null;
};

type ProfileLookupRow = {
  id: string;
  full_name: string | null;
  email: string | null;
};

const STATS_WINDOW_DAYS = 30;
const STATS_ROW_LIMIT = 5000;
const PAGE_SIZE = 25;

function statusClass(status: EmailStatusFilter): string {
  switch (status) {
    case 'queued': return 'bg-slate-100 text-slate-700 border-slate-200';
    case 'sent': return 'bg-sky-50 text-sky-700 border-sky-200';
    case 'delivered': return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'opened': return 'bg-violet-50 text-violet-700 border-violet-200';
    case 'clicked': return 'bg-cyan-50 text-cyan-700 border-cyan-200';
    case 'bounced': return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'complained': return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'trouble':
    case 'failed': return 'bg-red-50 text-red-700 border-red-200';
    case 'all':
    default:
      return 'bg-gray-100 text-gray-700 border-gray-200';
  }
}

function statusFilterClass(status: EmailStatusFilter, isActive: boolean): string {
  if (status === 'all') {
    return isActive
      ? 'bg-gray-900 text-white border-gray-900'
      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300';
  }

  const tone = statusClass(status);
  const outline = tone.replace(/bg-[^ ]+/, 'bg-white');
  return isActive ? tone : `${outline} hover:opacity-80`;
}

function isIncident(row: { status: EmailDeliveryStatus; acknowledged_at: string | null }): boolean {
  return EMAIL_TROUBLE_STATUSES.includes(row.status) && !row.acknowledged_at;
}

function isBulkRetryable(row: EmailDeliveryRow): boolean {
  return row.status === 'failed' && isRetryableEmailTemplate(row.template_key);
}

const SELECT_COLUMNS = 'id, provider_message_id, template_key, status, recipient_email, recipient_user_id, copropriete_id, ag_id, subject, legal_event_type, legal_reference, created_at, sent_at, delivered_at, opened_at, clicked_at, failed_at, bounced_at, complained_at, last_error, next_retry_at, acknowledged_at';

export default async function AdminEmailsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { admin } = await requireAdminPage();

  const resolvedParams = await searchParams;
  const filters = parseAdminEmailsFilters((key) => resolvedParams[key]);
  const currentPage = Math.max(1, Number(resolvedParams.page) || 1);

  const { count } = await applyAdminEmailFilters(
    admin.from('email_deliveries').select('id', { count: 'exact', head: true }),
    filters,
  );
  const totalItems = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const rangeStart = (safePage - 1) * PAGE_SIZE;

  const pageQuery = applyAdminEmailFilters(admin.from('email_deliveries').select(SELECT_COLUMNS), filters)
    .order('created_at', { ascending: filters.sort === 'asc' })
    .order('id')
    .range(rangeStart, rangeStart + PAGE_SIZE - 1);

  const [pageResult, statsResult, openIncidentsResult, incidentsResult, coproFilterResult, userFilterResult] = await Promise.all([
    pageQuery,
    admin
      .from('email_deliveries')
      .select('template_key, status, created_at')
      .order('created_at', { ascending: false })
      .limit(STATS_ROW_LIMIT),
    admin
      .from('email_deliveries')
      .select('id', { count: 'exact', head: true })
      .in('status', EMAIL_TROUBLE_STATUSES)
      .is('acknowledged_at', null),
    admin
      .from('email_deliveries')
      .select('id, status, recipient_email, subject, template_key, last_error, created_at')
      .in('status', EMAIL_TROUBLE_STATUSES)
      .is('acknowledged_at', null)
      .order('created_at', { ascending: false })
      .limit(5),
    filters.copro ? admin.from('coproprietes').select('id, nom').eq('id', filters.copro).maybeSingle() : Promise.resolve({ data: null }),
    filters.user ? admin.from('profiles').select('id, full_name, email').eq('id', filters.user).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  const pageRows = (pageResult.data ?? []) as EmailDeliveryRow[];
  const statsRows = (statsResult.data ?? []) as EmailStatsRow[];
  const incidentRows = (incidentsResult.data ?? []) as IncidentSummaryRow[];
  const openIncidents = openIncidentsResult.count ?? 0;
  const stats = computeEmailStats(statsRows, STATS_WINDOW_DAYS);
  const templateOptions = [...new Set(statsRows.map((row) => row.template_key))]
    .sort((a, b) => templateLabel(a).localeCompare(templateLabel(b), 'fr'));
  if (filters.template && !templateOptions.includes(filters.template)) templateOptions.push(filters.template);
  const lastTrackedAt = statsRows[0]?.created_at ?? null;

  const coproIds = [...new Set(pageRows.map((row) => row.copropriete_id).filter(Boolean) as string[])];
  const userIds = [...new Set(pageRows.map((row) => row.recipient_user_id).filter(Boolean) as string[])];

  const [coproLookupRows, profileLookupRows] = await Promise.all([
    coproIds.length > 0
      ? admin.from('coproprietes').select('id, nom').in('id', coproIds)
      : Promise.resolve({ data: [] as CoproLookupRow[] }),
    userIds.length > 0
      ? admin.from('profiles').select('id, full_name, email').in('id', userIds)
      : Promise.resolve({ data: [] as ProfileLookupRow[] }),
  ]);

  const coproNameById = new Map((coproLookupRows.data ?? []).map((item) => [item.id, item.nom ?? 'Copropriété']));
  const profileById = new Map((profileLookupRows.data ?? []).map((item) => [item.id, item]));

  const listValues = {
    q: filters.query,
    status: filters.status === 'all' ? '' : filters.status,
    template: filters.template,
    period: filters.period === 'all' ? '' : filters.period,
    copro: filters.copro,
    user: filters.user,
    sort: filters.sort === 'asc' ? 'asc' : '',
  };
  const hrefWith = (overrides: Record<string, string>) => buildAdminListHref('/admin/emails', { ...listValues, ...overrides });
  const selectableAckIds = pageRows.filter(isIncident).map((row) => row.id);
  const coproFilter = coproFilterResult.data as CoproLookupRow | null;
  const userFilter = userFilterResult.data as ProfileLookupRow | null;
  const fromHref = hrefWith({ page: safePage > 1 ? String(safePage) : '' });

  return (
    <div className="space-y-6 pb-16">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-gray-900">Suivi des e-mails</h1>
          <p className="mt-0.5 text-xs text-gray-500">
            Vue métier issue de <code>email_deliveries</code>, mise à jour par le webhook Resend et un rattrapage quotidien.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AdminExportLink
            resource="emails"
            params={{
              q: filters.query,
              status: filters.status === 'all' ? undefined : filters.status,
              template: filters.template,
              period: filters.period === 'all' ? undefined : filters.period,
              copro: filters.copro,
              user: filters.user,
              sort: filters.sort === 'asc' ? 'asc' : undefined,
            }}
          />
          <AdminEmailSyncButton />
          <Link
            href="/admin/emails/adresses"
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            <ShieldOff size={14} /> Adresses bloquées
          </Link>
          <Link
            href="https://resend.com/emails"
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Ouvrir Resend <ExternalLink size={14} />
          </Link>
        </div>
      </div>

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <AdminStatCard
          label="À traiter"
          value={openIncidents}
          sub="Échecs, rebonds et plaintes non traités"
          icon={ShieldAlert}
          color="bg-red-50 text-red-600"
          danger={openIncidents > 0}
        />
        <AdminStatCard
          label={`Livraison (${STATS_WINDOW_DAYS} j)`}
          value={formatPercent(stats.overall.deliveryRate)}
          sub={`${stats.overall.delivered} livrés sur ${stats.overall.total - stats.overall.unconfirmed} confirmés${stats.overall.unconfirmed ? ` · ${stats.overall.unconfirmed} non confirmés` : ''}`}
          icon={Send}
          color="bg-sky-50 text-sky-600"
          danger={stats.overall.incidentRate !== null && stats.overall.incidentRate >= 0.1}
        />
        <AdminStatCard
          label={`Ouverture (${STATS_WINDOW_DAYS} j)`}
          value={formatPercent(stats.overall.openRate)}
          sub={`${stats.overall.opened} ouverts ou cliqués sur ${stats.overall.delivered} livrés · indicatif`}
          icon={MailCheck}
          color="bg-emerald-50 text-emerald-600"
        />
        <AdminStatCard
          label="Historique filtré"
          value={totalItems}
          sub={lastTrackedAt ? `Dernier suivi : ${formatDateTime(lastTrackedAt)}` : 'Aucun événement suivi pour le moment'}
          icon={CheckCircle2}
          color="bg-violet-50 text-violet-600"
        />
      </section>

      {incidentRows.length > 0 && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle size={16} className="text-amber-700" />
              <h2 className="text-sm font-semibold text-amber-900">Derniers incidents de délivrabilité</h2>
            </div>
            {openIncidents > incidentRows.length && (
              <Link href={buildAdminListHref('/admin/emails', { status: 'trouble' })} className="text-xs font-medium text-amber-900 underline hover:no-underline">
                Voir les {openIncidents} incidents à traiter
              </Link>
            )}
          </div>
          <div className="mt-3 space-y-2">
            {incidentRows.map((row) => (
              <div key={row.id} className="flex flex-col gap-2 rounded-xl border border-amber-100 bg-white/70 px-3 py-2.5 md:flex-row md:items-start md:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-semibold ${statusClass(row.status)}`}>
                      {statusLabel(row.status)}
                    </span>
                    <span className="text-sm font-medium text-gray-900">{row.recipient_email}</span>
                  </div>
                  <p className="mt-1 text-xs text-gray-700">
                    {templateLabel(row.template_key)}{row.subject ? ` · ${row.subject}` : ''}
                  </p>
                  {row.last_error && <p className="mt-1 text-xs text-red-700">{row.last_error}</p>}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <span className="text-xs text-gray-500">{formatDateTime(row.created_at)}</span>
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {row.status === 'failed' && isRetryableEmailTemplate(row.template_key) && <AdminEmailRetryButton deliveryId={row.id} />}
                    <AdminEmailActionButton label="Marquer traité" body={{ action: 'acknowledge', deliveryId: row.id }} />
                    <Link href={`/admin/emails/${row.id}?from=${encodeURIComponent(fromHref)}`} className="text-xs text-blue-700 hover:underline">Détail</Link>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {stats.byTemplate.length > 0 && (
        <details className="rounded-xl border border-gray-200 bg-white shadow-sm">
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-gray-800">
            Délivrabilité par type d’e-mail ({STATS_WINDOW_DAYS} derniers jours)
          </summary>
          <div className="overflow-x-auto border-t border-gray-100">
            <table className="min-w-full divide-y divide-gray-100 text-sm">
              <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Type</th>
                  <th className="px-3 py-2 text-right font-semibold">Envois</th>
                  <th className="px-3 py-2 text-right font-semibold">Livrés</th>
                  <th className="px-3 py-2 text-right font-semibold">Ouverts</th>
                  <th className="px-3 py-2 text-right font-semibold">Incidents</th>
                  <th className="px-3 py-2 text-right font-semibold">Non confirmés</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {stats.byTemplate.map((row) => (
                  <tr key={row.templateKey} className="hover:bg-gray-50/70">
                    <td className="px-3 py-2">
                      <Link href={hrefWith({ template: row.templateKey, page: '' })} className="text-gray-900 hover:text-blue-700 hover:underline">
                        {templateLabel(row.templateKey)}
                      </Link>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.total}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatPercent(row.deliveryRate)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatPercent(row.openRate)}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${row.incidents > 0 ? 'font-semibold text-red-700' : 'text-gray-500'}`}>
                      {row.incidents}{row.incidentRate !== null && row.incidents > 0 ? ` (${formatPercent(row.incidentRate)})` : ''}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-gray-500">{row.unconfirmed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      <div className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="w-full sm:w-96">
            <AdminSearch placeholder="Destinataire, sujet, template, référence…" defaultValue={filters.query} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={hrefWith({ status: '', page: '' })}
              className={`px-2.5 py-1 text-xs rounded-full border ${statusFilterClass('all', filters.status === 'all')}`}
            >
              Tous
            </Link>
            {(['trouble', ...EMAIL_STATUSES] as const).map((currentStatus) => (
              <Link
                key={currentStatus}
                href={hrefWith({ status: currentStatus, page: '' })}
                className={`px-2.5 py-1 text-xs rounded-full border ${statusFilterClass(currentStatus, filters.status === currentStatus)}`}
              >
                {statusLabel(currentStatus)}
              </Link>
            ))}
          </div>
        </div>

        <form method="get" action="/admin/emails" className="flex flex-wrap items-end gap-3 text-xs">
          {filters.query && <input type="hidden" name="q" value={filters.query} />}
          {filters.status !== 'all' && <input type="hidden" name="status" value={filters.status} />}
          {filters.copro && <input type="hidden" name="copro" value={filters.copro} />}
          {filters.user && <input type="hidden" name="user" value={filters.user} />}
          <label className="flex flex-col gap-1 text-gray-500">
            Type
            <select name="template" defaultValue={filters.template} className="rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-800">
              <option value="">Tous les types</option>
              {templateOptions.map((key) => (
                <option key={key} value={key}>{templateLabel(key)}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-gray-500">
            Période
            <select name="period" defaultValue={filters.period} className="rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-800">
              <option value="all">Toute la période</option>
              <option value="7">7 derniers jours</option>
              <option value="30">30 derniers jours</option>
              <option value="90">90 derniers jours</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-gray-500">
            Tri
            <select name="sort" defaultValue={filters.sort} className="rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-800">
              <option value="desc">Plus récents d’abord</option>
              <option value="asc">Plus anciens d’abord</option>
            </select>
          </label>
          <button type="submit" className="rounded-lg bg-gray-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-gray-800">Appliquer</button>
          {(filters.template || filters.period !== 'all' || filters.sort === 'asc' || filters.copro || filters.user) && (
            <Link href={hrefWith({ template: '', period: '', sort: '', copro: '', user: '', page: '' })} className="pb-1.5 text-sm text-gray-500 underline hover:text-gray-700">
              Réinitialiser
            </Link>
          )}
        </form>

        {(filters.copro || filters.user) && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {filters.copro && (
              <Link href={hrefWith({ copro: '', page: '' })} className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-indigo-800 hover:bg-indigo-100">
                Copropriété : {coproFilter?.nom ?? 'inconnue'} ✕
              </Link>
            )}
            {filters.user && (
              <Link href={hrefWith({ user: '', page: '' })} className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-indigo-800 hover:bg-indigo-100">
                Destinataire : {userFilter?.full_name || userFilter?.email || 'inconnu'} ✕
              </Link>
            )}
          </div>
        )}
      </div>

      <BulkSelectionProvider key={hrefWith({ page: String(safePage) })}>
      <BulkActionBar kind="retry-emails" selectableIds={pageRows.filter(isBulkRetryable).map((row) => row.id)} />
      <BulkActionBar kind="ack-emails" selectableIds={selectableAckIds} />

      <div className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">Statut</th>
                <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">Type</th>
                <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">Destinataire</th>
                <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">Contexte</th>
                <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">Détail</th>
                <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">Suivi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {pageRows.map((row) => {
                const recipientProfile = row.recipient_user_id ? profileById.get(row.recipient_user_id) : null;
                const coproName = row.copropriete_id ? coproNameById.get(row.copropriete_id) : null;
                const incident = isIncident(row);

                return (
                  <tr key={row.id} className="hover:bg-gray-50/70">
                    <td className="px-3 py-2 align-top">
                      <div className="flex items-center gap-2">
                        {(isBulkRetryable(row) || incident) && <BulkCheckbox id={row.id} label={row.recipient_email} />}
                        <span className={`inline-flex rounded border px-2 py-0.5 text-xs font-semibold ${statusClass(row.status)}`}>
                          {statusLabel(row.status)}
                        </span>
                      </div>
                      {row.acknowledged_at && EMAIL_TROUBLE_STATUSES.includes(row.status) && (
                        <p className="mt-1 text-[11px] text-gray-500">Traité le {formatDateTime(row.acknowledged_at)}</p>
                      )}
                    </td>
                    <td className="px-3 py-2 align-top">
                      <p className="font-medium text-gray-900">{templateLabel(row.template_key)}</p>
                      <p className="text-xs text-gray-500">{row.legal_event_type ?? emailTemplateCategory(row.template_key)}</p>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <p className="text-gray-900">{recipientProfile?.full_name || row.recipient_email}</p>
                      {recipientProfile?.full_name && <p className="text-xs text-gray-500">{row.recipient_email}</p>}
                      {row.recipient_user_id && (
                        <Link href={`/admin/utilisateurs/${row.recipient_user_id}?from=emails`} className="mt-1 inline-flex text-xs text-blue-700 hover:text-blue-900 hover:underline">
                          Ouvrir la fiche utilisateur
                        </Link>
                      )}
                    </td>
                    <td className="px-3 py-2 align-top text-xs text-gray-600">
                      <div className="space-y-1">
                        {row.copropriete_id && (
                          <div>
                            <span className="text-gray-500">Copropriété :</span>{' '}
                            <Link href={`/admin/coproprietes/${row.copropriete_id}`} className="text-blue-700 hover:text-blue-900 hover:underline">
                              {coproName ?? 'Ouvrir'}
                            </Link>
                          </div>
                        )}
                        {row.ag_id && <div className="text-gray-500">Liée à une assemblée générale</div>}
                        {!row.copropriete_id && !row.ag_id && !row.recipient_user_id && <span>—</span>}
                      </div>
                    </td>
                    <td className="px-3 py-2 align-top text-xs text-gray-600">
                      <p className="max-w-[320px] text-sm text-gray-800">{row.subject ?? '—'}</p>
                      {row.legal_reference && <p className="mt-1">Réf. {row.legal_reference}</p>}
                      {row.last_error ? (
                        <p className="mt-1 text-red-700">{row.last_error}</p>
                      ) : row.next_retry_at ? (
                        <p className="mt-1 text-amber-700">Relance possible : {formatDateTime(row.next_retry_at)}</p>
                      ) : (
                        <p className="mt-1 text-gray-500">Aucune erreur remontée</p>
                      )}
                    </td>
                    <td className="px-3 py-2 align-top text-xs text-gray-600">
                      <div className="space-y-1">
                        <p>Créé : {formatDateTime(row.created_at)}</p>
                        {row.sent_at && <p>Envoyé : {formatDateTime(row.sent_at)}</p>}
                        {row.delivered_at && <p>Livré : {formatDateTime(row.delivered_at)}</p>}
                        {row.opened_at && <p>Ouvert : {formatDateTime(row.opened_at)}</p>}
                        {row.clicked_at && <p>Cliqué : {formatDateTime(row.clicked_at)}</p>}
                        <p>
                          <Link href={`/admin/emails/${row.id}?from=${encodeURIComponent(fromHref)}`} className="text-blue-700 hover:text-blue-900 hover:underline">
                            Voir le détail
                          </Link>
                        </p>
                        {row.provider_message_id && (
                          <a
                            href={`https://resend.com/emails/${row.provider_message_id}`}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 hover:underline"
                          >
                            Voir dans Resend <ExternalLink size={12} />
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {pageRows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-sm text-gray-500">
                    Aucun e-mail suivi pour ce filtre.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      </BulkSelectionProvider>

      <AdminPagination
        currentPage={safePage}
        totalPages={totalPages}
        totalItems={totalItems}
        pageSize={PAGE_SIZE}
        prevHref={hrefWith({ page: safePage - 1 > 1 ? String(safePage - 1) : '' })}
        nextHref={hrefWith({ page: String(Math.min(totalPages, safePage + 1)) })}
      />
    </div>
  );
}
