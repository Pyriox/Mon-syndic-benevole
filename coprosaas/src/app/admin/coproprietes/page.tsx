// ============================================================
// Admin — Copropriétés (vue opérationnelle : lots, incidents, dépenses)
// La vue financière (abonnements) est sur /admin/abonnements
// Filtres, tri, pagination, score de santé et compteurs sont calculés en base
// (RPC admin_copros_overview) : aucune table n'est chargée en entier.
// ============================================================
import { createAdminClient } from '@/lib/supabase/admin';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import AdminCoproActions from '../AdminCoproActions';
import AdminImpersonate from '../AdminImpersonate';
import AdminStripeSyncButton from '../AdminStripeSyncButton';
import AdminCoproFilters from '../AdminCoproFilters';
import AdminSearch from '../AdminSearch';
import AdminPagination from '../AdminPagination';
import AdminStatCard from '../AdminStatCard';
import AdminExportLink from '../AdminExportLink';
import { parseAdminCoprosFilters } from '@/lib/admin-list-filters';
import { Suspense } from 'react';
import {
  Building2, DoorOpen, Users,
  ExternalLink,
} from 'lucide-react';
import { isAdminUser } from '@/lib/admin-config';
import { fetchAdminCoprosOverview, type AdminCoproRow } from '@/lib/admin-overview';
import { appendAdminFrom, buildAdminListHref } from '@/lib/admin-list-params';
import { formatAdminCurrency, formatAdminDate } from '@/lib/admin-format';
import { PlanBadge } from '../AdminBadges';

/** Quand plan_period_end est absent pour un essai, on estime la fin à created_at + 14 jours. */
function trialEndEstimate(createdAt: string): string {
  return new Date(new Date(createdAt).getTime() + 14 * 86400 * 1000).toISOString();
}

function getHealthDetails(c: AdminCoproRow): string[] {
  const details: string[] = [];
  if (c.lots_count === 0) details.push('0 lot');
  if (c.members_count === 0) details.push('0 copropriétaire');
  if (c.open_incidents > 0) details.push(`${c.open_incidents} incident${c.open_incidents > 1 ? 's' : ''} ouvert${c.open_incidents > 1 ? 's' : ''}`);
  if (c.plan === 'passe_du') details.push('plan impayé');
  if (c.plan === 'inactif') details.push('plan inactif');
  if (c.plan === 'resilie') details.push('plan résilié');
  return details.length > 0 ? details : ['Aucun signal'];
}

export default async function AdminCopropietesPage({
  searchParams,
}: {
  searchParams: Promise<{
    plan?: string;
    q?: string;
    page?: string;
    sort?: string;
    order?: string;
    orphaned?: string;
    no_lots?: string;
    no_members?: string;
    risk?: string;
  }>;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !(await isAdminUser(user.id, supabase))) redirect('/dashboard');

  const resolvedParams = await searchParams;
  const { plan: planFilter, q, page } = resolvedParams;
  const filters = parseAdminCoprosFilters((key) => resolvedParams[key as keyof typeof resolvedParams]);
  const {
    search: query,
    sort: sortBy,
    order: sortOrder,
    orphaned: filterOrphaned,
    noLots: filterNoLots,
    noMembers: filterNoMembers,
    risk: filterRisk,
  } = filters;
  const currentPage = Math.max(1, Number(page) || 1);
  const PAGE_SIZE = 20;

  const admin = createAdminClient();
  const overviewParams = { ...filters, limit: PAGE_SIZE };

  const firstPage = await fetchAdminCoprosOverview(admin, { ...overviewParams, offset: (currentPage - 1) * PAGE_SIZE });
  const totalItems = firstPage.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  // Page demandée au-delà de la dernière : on recharge la dernière page existante.
  const pageResult = safePage !== currentPage && firstPage.data
    ? await fetchAdminCoprosOverview(admin, { ...overviewParams, offset: (safePage - 1) * PAGE_SIZE })
    : firstPage;

  const overview = pageResult.data;
  const pagedCopros = overview?.rows ?? [];
  const stats = overview?.stats;
  const summary = overview?.summary;

  // Les comptes admin ne sont pas impersonables : on ne lit que les syndics de la page
  const pageSyndicIds = [...new Set(pagedCopros.flatMap((c) => (c.syndic_id ? [c.syndic_id] : [])))];
  const { data: adminRows } = pageSyndicIds.length > 0
    ? await admin.from('admin_users').select('user_id').in('user_id', pageSyndicIds)
    : { data: [] };
  const adminUserIds = new Set((adminRows ?? []).map((r) => r.user_id as string));

  const orphanedCount = summary?.orphaned ?? 0;
  const withoutLotsCount = summary?.no_lots ?? 0;
  const withoutMembersCount = summary?.no_members ?? 0;
  const criticalRiskCount = summary?.critical ?? 0;

  const hrefWith = (next: Partial<{ plan: string; q: string; page: string; sort: string; order: string; orphaned: string; no_lots: string; no_members: string; risk: string }>) => buildAdminListHref(
    '/admin/coproprietes',
    {
      plan: next.plan ?? planFilter ?? '',
      q: next.q ?? q ?? '',
      page: next.page ?? String(safePage),
      sort: next.sort ?? sortBy,
      order: next.order ?? sortOrder,
      orphaned: next.orphaned ?? (filterOrphaned ? '1' : '0'),
      no_lots: next.no_lots ?? (filterNoLots ? '1' : '0'),
      no_members: next.no_members ?? (filterNoMembers ? '1' : '0'),
      risk: next.risk ?? (filterRisk ? 'high' : ''),
    },
    {
      sort: 'created',
      order: 'desc',
      page: '1',
      orphaned: '0',
      no_lots: '0',
      no_members: '0',
      risk: '',
    },
  );

  const currentListHref = hrefWith({ page: String(safePage) });
  const resetOperationalHref = hrefWith({
    plan: '',
    q: '',
    page: '1',
    sort: 'created',
    order: 'desc',
    orphaned: '0',
    no_lots: '0',
    no_members: '0',
    risk: '',
  });
  const activeOperationalFilters = [planFilter, query, filterOrphaned ? 'orphaned' : '', filterNoLots ? 'no-lots' : '', filterNoMembers ? 'no-members' : '', filterRisk ? 'risk' : '']
    .filter(Boolean)
    .length;

  return (
    <div className="space-y-6 pb-16">
      {/* ── Header ── */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-bold text-gray-900">
            Copropriétés
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Vue opérationnelle. Modifications via les actions disponibles.
          </p>
        </div>
      </div>

      {pageResult.error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          Impossible de charger la liste des copropriétés. Vérifiez que la migration 20261227_admin_aggregates est appliquée, puis rechargez la page.
        </div>
      )}

      {/* ── Filters, stats, table ── */}
      <Suspense><AdminSearch placeholder="Rechercher une copropriete, ville, CP..." defaultValue={q ?? ''} /></Suspense>

          {/* ── Stats ── */}
          <div className="flex items-center gap-4 flex-wrap">
            <AdminStatCard label="Total copropriétés" value={stats ? stats.total : '—'} color="bg-blue-100 text-blue-600" icon={Building2} />
            <AdminExportLink
              resource="coproprietes"
              params={{
                plan: filters.plan,
                q: query,
                sort: sortBy,
                order: sortOrder,
                orphaned: filterOrphaned ? '1' : undefined,
                no_lots: filterNoLots ? '1' : undefined,
                no_members: filterNoMembers ? '1' : undefined,
                risk: filterRisk ? 'high' : undefined,
              }}
            />
            <Link
              href="/admin/abonnements"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 hover:text-indigo-800 hover:underline"
            >
              Voir les abonnements & revenus <ExternalLink size={11} />
            </Link>
          </div>

          {/* ── Filtres rapides ── */}
          <Suspense>
            <AdminCoproFilters
              counts={{
                essai: stats?.essai ?? 0,
                actif: stats?.actif ?? 0,
                inactif: stats?.inactif ?? 0,
                resilie: stats?.resilie ?? 0,
                passe_du: stats?.passe_du ?? 0,
                total: stats?.total ?? 0,
                lots: stats?.lots ?? 0,
                coproprietaires: stats?.members ?? 0,
              }}
              activePlan={planFilter ?? ''}
            />
          </Suspense>

          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 flex-wrap">
              <Link
                href={hrefWith({ orphaned: filterOrphaned ? '0' : '1', page: '1' })}
                className={`px-2.5 py-1 rounded-full border font-medium ${filterOrphaned ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-indigo-300'}`}
              >
                Sans syndic assigné ({orphanedCount})
              </Link>
              <Link
                href={hrefWith({ no_lots: filterNoLots ? '0' : '1', page: '1' })}
                className={`px-2.5 py-1 rounded-full border font-medium ${filterNoLots ? 'bg-orange-600 border-orange-600 text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-orange-300'}`}
              >
                0 lot importé ({withoutLotsCount})
              </Link>
              <Link
                href={hrefWith({ no_members: filterNoMembers ? '0' : '1', page: '1' })}
                className={`px-2.5 py-1 rounded-full border font-medium ${filterNoMembers ? 'bg-teal-600 border-teal-600 text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-teal-300'}`}
              >
                0 copropriétaire ({withoutMembersCount})
              </Link>
              <Link
                href={hrefWith({ risk: filterRisk ? '' : 'high', page: '1' })}
                className={`px-2.5 py-1 rounded-full border font-medium ${filterRisk ? 'bg-red-600 border-red-600 text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-red-300'}`}
              >
                Santé critique ({criticalRiskCount})
              </Link>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {([
                { key: 'created:desc', label: 'Récentes' },
                { key: 'name:asc', label: 'Nom A-Z' },
                { key: 'health:asc', label: 'Santé critique' },
                { key: 'renewal:asc', label: 'Renouvellement' },
                { key: 'incidents:desc', label: 'Risques ouverts' },
              ] as const).map((item) => {
                const [nextSort, nextOrder] = item.key.split(':');
                const active = sortBy === nextSort && sortOrder === nextOrder;
                return (
                  <Link
                    key={item.key}
                    href={hrefWith({ sort: nextSort, order: nextOrder, page: '1' })}
                    className={`px-2.5 py-1 rounded-full border font-medium ${active ? 'bg-gray-800 text-white border-gray-800' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-400'}`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </div>
            <p className="text-gray-500">
              {totalItems} résultat{totalItems > 1 ? 's' : ''}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
              <div>
                <p className="text-sm font-semibold text-slate-800">
                  {activeOperationalFilters > 0 ? 'Vue filtrée' : 'Vue globale des copropriétés'}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  {totalItems} copropriété(s) correspondent aux filtres. {criticalRiskCount} présentent un risque élevé et {orphanedCount} sont sans syndic assigné.
                </p>
              </div>
              {activeOperationalFilters > 0 && (
                <Link href={resetOperationalHref} className="text-xs font-medium text-indigo-600 hover:text-indigo-800">
                  Réinitialiser tous les filtres
                </Link>
              )}
            </div>
          </div>

          {/* ── Table copropriétés ── */}
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
            <table className="w-full min-w-[980px] text-sm">
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50">
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Copropriété</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide hidden md:table-cell">Syndic</th>
                  <th className="text-center px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                    <DoorOpen size={11} className="inline mr-0.5" />Lots
                  </th>
                  <th className="text-center px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide hidden md:table-cell">
                    <Users size={11} className="inline mr-0.5" />Copro.
                  </th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide hidden lg:table-cell">Activité / Risques</th>
                  <th className="text-center px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Santé</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Plan</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide hidden xl:table-cell">Échéance</th>
                  <th className="px-4 py-3 w-10" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {pagedCopros.length === 0 && (
                  <tr><td colSpan={9} className="px-4 py-8 text-center text-sm text-gray-400">{pageResult.error ? 'Liste indisponible' : 'Aucune copropriété pour ce filtre'}</td></tr>
                )}
                {pagedCopros.map((c) => {
                  const openInc = c.open_incidents;
                  const health = c.health;
                  const healthDetails = getHealthDetails(c);
                  const healthCls = health >= 80
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : health >= 60
                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                      : 'bg-red-50 text-red-700 border-red-200';
                  const healthLabel = health >= 80 ? 'OK' : health >= 60 ? 'À surveiller' : 'Critique';
                  return (
                    <tr key={c.id} className={`hover:bg-gray-50 transition-colors ${c.plan === 'passe_du' ? 'bg-red-50/30' : ''}`}>
                      <td className="px-4 py-3">
                        <Link
                          href={appendAdminFrom(`/admin/coproprietes/${c.id}`, currentListHref)}
                          className="font-medium text-gray-800 hover:text-indigo-700 hover:underline"
                        >
                          {c.nom}
                        </Link>
                        <p className="text-xs text-gray-400">{c.ville}</p>
                      </td>
                      <td className="px-4 py-3 hidden md:table-cell">
                        <p className="text-xs text-gray-700 truncate max-w-[130px]">{c.syndic_name ?? '—'}</p>
                        <p className="text-xs text-gray-400 truncate max-w-[130px]">{c.syndic_email ?? ''}</p>
                        {c.syndic_id ? (
                          <Link
                            href={appendAdminFrom(`/admin/utilisateurs/${c.syndic_id}`, currentListHref)}
                            className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-800"
                          >
                            Ouvrir <ExternalLink size={10} />
                          </Link>
                        ) : (
                          <span className="mt-1 inline-flex text-[11px] text-orange-600">Aucun syndic lié</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-indigo-50 text-indigo-700 text-xs font-bold">
                          {c.lots_count}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center hidden md:table-cell">
                        <span className="text-xs text-gray-600 font-medium">{c.members_count}</span>
                      </td>
                      <td className="px-4 py-3 hidden lg:table-cell">
                        <div className="space-y-0.5">
                          <p className="text-xs text-gray-700">
                            {c.ag_count} AG · {formatAdminCurrency(c.depenses_total)} dépenses
                          </p>
                          {openInc > 0 ? (
                            <p className="text-xs font-medium text-red-600">
                              {openInc} incident{openInc > 1 ? 's' : ''} ouvert{openInc > 1 ? 's' : ''}
                            </p>
                          ) : (
                            <p className="text-xs text-gray-400">Aucun incident ouvert</p>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <div title={healthDetails.join(' · ')}>
                          <span className={`inline-flex min-w-12 justify-center text-xs px-2 py-1 rounded-md border font-semibold ${healthCls}`}>
                            {healthLabel} · {health}
                          </span>
                          <p className="mt-1 text-[11px] text-gray-400 leading-tight max-w-[150px] mx-auto">
                            {healthDetails.slice(0, 2).join(' · ')}
                          </p>
                        </div>
                      </td>
                      <td className="px-4 py-3"><PlanBadge plan={c.plan} planId={c.plan_id} /></td>
                      <td className="px-4 py-3 text-xs text-gray-600 hidden xl:table-cell">
                        {(c.plan === 'essai' || !c.plan)
                          ? (c.plan_period_end
                              ? <span className="text-amber-700 font-medium">{formatAdminDate(c.plan_period_end)}</span>
                              : <span className="text-amber-600" title="Estimé à partir de la date d'inscription (created_at + 14j)">~&nbsp;{formatAdminDate(trialEndEstimate(c.created_at))}</span>
                            )
                          : (
                              <span className={c.plan === 'actif' && c.plan_cancel_at_period_end ? 'text-orange-600 font-medium' : undefined}>
                                {c.plan_period_end ? formatAdminDate(c.plan_period_end) : '—'}
                              </span>
                            )
                        }
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-end gap-1">
                          <div className="flex items-center gap-1 justify-end">
                            {typeof c.syndic_email === 'string' && c.syndic_email.length > 0 && (!c.syndic_id || !adminUserIds.has(c.syndic_id)) && (
                              <AdminImpersonate email={c.syndic_email} iconOnly />
                            )}
                            <AdminCoproActions coproId={c.id} coproNom={c.nom} isOrphaned={!c.syndic_id} adresse={c.adresse} codePostal={c.code_postal} ville={c.ville} nombreLots={c.nombre_lots} contextHref={currentListHref} />
                          </div>
                          {(c.stripe_subscription_id || c.stripe_customer_id) && (
                            <AdminStripeSyncButton coproId={c.id} coproNom={c.nom} />
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <AdminPagination
            currentPage={safePage}
            totalPages={totalPages}
            totalItems={totalItems}
            pageSize={PAGE_SIZE}
            prevHref={hrefWith({ page: String(Math.max(1, safePage - 1)) })}
            nextHref={hrefWith({ page: String(Math.min(totalPages, safePage + 1)) })}
          />
    </div>
  );
}
