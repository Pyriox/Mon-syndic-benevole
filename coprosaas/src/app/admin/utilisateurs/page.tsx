// ============================================================
// Admin — Gestion des utilisateurs
// Table unifiée syndics + membres, avec rôle, copropriétés,
// journal d'activité et raccourcis support.
// Filtres, tri, pagination et KPI sont calculés en base (RPC admin_users_*).
// ============================================================
import Link from 'next/link';
import type { ElementType } from 'react';
import AdminUserActions from '../AdminUserActions';
import AdminSearch from '../AdminSearch';
import AdminPagination from '../AdminPagination';
import AdminStatCard from '../AdminStatCard';
import AdminExportLink from '../AdminExportLink';
import { BulkActionBar, BulkCheckbox, BulkSelectionProvider } from '../AdminBulkSelection';
import { Suspense } from 'react';
import { Users, UserCheck, CheckCircle2, LifeBuoy } from 'lucide-react';

import { requireAdminPage } from '@/lib/admin-page';
import { listAllAdminAuthUsers } from '@/lib/admin-auth-users';
import { excludeAdminsFromKpis, lastVisitAt, splitLinkedCopros } from '@/lib/admin-users';
import { getPendingDeletion } from '@/lib/pending-deletion';
import { parseAdminUsersFilters } from '@/lib/admin-list-filters';
import { formatRelativeDayLabel } from '@/lib/admin-date';
import { appendAdminFrom, buildAdminListHref } from '@/lib/admin-list-params';
import { formatAdminDate } from '@/lib/admin-format';
import { fetchAdminUsersKpis, fetchAdminUsersOverview, type AdminUserRow } from '@/lib/admin-overview';
import { RoleBadge } from '../AdminBadges';

type LinkedCopro = {
  id: string;
  nom: string;
  plan: string | null;
  plan_id: string | null;
};

function timeAgo(s: string | null | undefined): string {
  return formatRelativeDayLabel(s);
}

function getInactivityBadge(lastActivityAt: string) {
  const diffInDays = Math.floor((Date.now() - new Date(lastActivityAt).getTime()) / 86400000);

  if (diffInDays >= 60) {
    return {
      label: 'Inactif 60j+',
      className: 'text-red-700 bg-red-50 border-red-200',
    };
  }

  if (diffInDays >= 30) {
    return {
      label: 'Inactif 30j+',
      className: 'text-amber-700 bg-amber-50 border-amber-200',
    };
  }

  return null;
}

export default async function AdminUtilisateursPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    role?: string;
    verified?: string;
    sort?: string;
    order?: string;
    page?: string;
    notice?: string;
  }>;
}) {
  const { user, admin } = await requireAdminPage();

  const resolvedParams = await searchParams;
  const { q, page, notice } = resolvedParams;
  const { search: query, role: roleFilter, verified: verifiedFilter, sort: sortBy, order: sortOrder } =
    parseAdminUsersFilters((key) => resolvedParams[key as keyof typeof resolvedParams]);
  const currentPage = Math.max(1, Number(page) || 1);
  const PAGE_SIZE = 25;

  const overviewParams = { search: query, role: roleFilter, verified: verifiedFilter, sort: sortBy, order: sortOrder, limit: PAGE_SIZE } as const;

  const [firstPage, kpisResult, adminsResult, authUsers] = await Promise.all([
    fetchAdminUsersOverview(admin, { ...overviewParams, offset: (currentPage - 1) * PAGE_SIZE }),
    fetchAdminUsersKpis(admin),
    fetchAdminUsersOverview(admin, { role: 'admin', limit: 200 }),
    // Les suppressions programmées ne sont lisibles que dans les métadonnées Auth.
    listAllAdminAuthUsers(admin, 1000).then((result) => result.users, () => null),
  ]);

  const total = firstPage.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  // Page demandée au-delà de la dernière : on recharge la dernière page existante.
  const pageResult = safePage !== currentPage && firstPage.data
    ? await fetchAdminUsersOverview(admin, { ...overviewParams, offset: (safePage - 1) * PAGE_SIZE })
    : firstPage;
  const pagedUsers: AdminUserRow[] = pageResult.data?.rows ?? [];
  const dataError = pageResult.error ?? kpisResult.error ?? adminsResult.error;
  // Sans la liste des admins, les compteurs clients ne peuvent pas être calculés.
  const kpiData = kpisResult.data && adminsResult.data
    ? excludeAdminsFromKpis(kpisResult.data, adminsResult.data.rows, new Date())
    : null;
  const adminCount = adminsResult.data?.total ?? 0;
  const allAccounts = kpisResult.data?.total ?? total;

  const pendingDeletions = new Map((authUsers ?? []).flatMap((account) => {
    const pending = getPendingDeletion(account.app_metadata);
    return pending ? [[account.id, pending.scheduled_for] as const] : [];
  }));

  // Copropriétés liées, uniquement pour les comptes de la page affichée. Un même compte
  // peut gérer une copropriété et être copropriétaire d'une autre : on cherche les deux.
  const userIds = pagedUsers.map((u) => u.id);
  const memberEmails = [...new Set(pagedUsers.flatMap((u) => (u.email ? [u.email, u.email.toLowerCase()] : [])))];

  const [syndicCoprosResult, memberByUserResult, memberByEmailResult] = await Promise.all([
    userIds.length > 0
      ? admin.from('coproprietes').select('id, nom, plan, plan_id, syndic_id').in('syndic_id', userIds)
      : Promise.resolve({ data: [], error: null }),
    userIds.length > 0
      ? admin.from('coproprietaires').select('user_id, email, copropriete_id').in('user_id', userIds)
      : Promise.resolve({ data: [], error: null }),
    memberEmails.length > 0
      ? admin.from('coproprietaires').select('user_id, email, copropriete_id').in('email', memberEmails)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const memberLinks = [...(memberByUserResult.data ?? []), ...(memberByEmailResult.data ?? [])] as Array<{ user_id: string | null; email: string | null; copropriete_id: string }>;
  const memberCoproIds = [...new Set(memberLinks.map((link) => link.copropriete_id))];
  const memberCoprosResult = memberCoproIds.length > 0
    ? await admin.from('coproprietes').select('id, nom, plan, plan_id').in('id', memberCoproIds)
    : { data: [], error: null };
  const linksError = syndicCoprosResult.error ?? memberByUserResult.error ?? memberByEmailResult.error ?? memberCoprosResult.error;

  const coproById = new Map<string, LinkedCopro>();
  for (const c of (memberCoprosResult.data ?? []) as LinkedCopro[]) {
    coproById.set(c.id, { id: c.id, nom: c.nom, plan: c.plan ?? null, plan_id: c.plan_id ?? null });
  }

  const coprosBySyndic: Record<string, LinkedCopro[]> = {};
  for (const c of (syndicCoprosResult.data ?? []) as Array<LinkedCopro & { syndic_id: string | null }>) {
    if (!c.syndic_id) continue;
    (coprosBySyndic[c.syndic_id] ??= []).push({ id: c.id, nom: c.nom, plan: c.plan ?? null, plan_id: c.plan_id ?? null });
  }

  const coprosByUserId: Record<string, LinkedCopro[]> = {};
  const coprosByEmail: Record<string, LinkedCopro[]> = {};
  const pushUnique = (bucket: Record<string, LinkedCopro[]>, key: string, copro: LinkedCopro) => {
    const list = (bucket[key] ??= []);
    if (!list.some((item) => item.id === copro.id)) list.push(copro);
  };
  for (const link of memberLinks) {
    const copro = coproById.get(link.copropriete_id);
    if (!copro) continue;
    if (link.user_id) pushUnique(coprosByUserId, link.user_id, copro);
    if (link.email) pushUnique(coprosByEmail, link.email.toLowerCase(), copro);
  }

  const nbUsers = kpiData?.total ?? 0;
  const nbUnconfirmed = kpiData?.unconfirmed ?? 0;
  const confirmedPct = nbUsers > 0 ? Math.round(((nbUsers - nbUnconfirmed) / nbUsers) * 100) : 0;
  const syndicCount = kpiData?.syndics ?? 0;
  const memberCount = kpiData?.members ?? 0;
  const hasActiveFilters = Boolean(query) || roleFilter !== 'all' || verifiedFilter !== 'all' || sortBy !== 'last_active' || sortOrder !== 'desc';

  const hrefWith = (next: Partial<{ q: string; role: string; verified: string; sort: string; order: string; page: string }>) => buildAdminListHref(
    '/admin/utilisateurs',
    {
      q: next.q ?? q ?? '',
      role: next.role ?? roleFilter,
      verified: next.verified ?? verifiedFilter,
      sort: next.sort ?? sortBy,
      order: next.order ?? sortOrder,
      page: next.page ?? String(safePage),
    },
    {
      role: 'all',
      verified: 'all',
      sort: 'last_active',
      order: 'desc',
      page: '1',
    },
  );

  const currentListHref = hrefWith({ page: String(safePage) });

  const kpis: Array<{ label: string; value: string | number; sub?: string; color: string; Icon: ElementType }> = [
    { label: 'Total',    value: kpiData ? nbUsers : '—',     sub: kpiData ? `+${kpiData.new_30d} sur 30 jours` : undefined, color: 'bg-blue-100 text-blue-600',    Icon: Users },
    { label: 'Syndics',  value: kpiData ? syndicCount : '—', sub: kpiData ? `${kpiData.syndics_verified} vérifiés` : undefined, color: 'bg-indigo-100 text-indigo-600', Icon: UserCheck },
    { label: 'Membres',  value: kpiData ? memberCount : '—', sub: kpiData ? `${kpiData.members_verified} vérifiés` : undefined, color: 'bg-teal-100 text-teal-600', Icon: Users },
    { label: 'Vérifiés', value: kpiData ? `${confirmedPct} %` : '—', sub: kpiData ? `${nbUnconfirmed} en attente` : undefined, color: 'bg-green-100 text-green-600', Icon: CheckCircle2 },
  ];

  return (
    <div className="space-y-8 pb-16">

      {/* ── En-tête + recherche ── */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Utilisateurs</h1>
          <p className="text-sm text-gray-500 mt-1">
            {kpiData
              ? `${nbUsers} comptes · ${syndicCount} syndics · ${memberCount} membres · +${kpiData.new_7d} sur 7 jours · hors ${adminCount} admin`
              : 'Compteurs indisponibles'}
          </p>
        </div>
        <Suspense><AdminSearch placeholder="Rechercher par email ou nom…" defaultValue={q ?? ''} /></Suspense>
      </div>

      {notice === 'erasure_incomplete' && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Compte supprimé, mais l’effacement des données personnelles liées (journaux, e-mails, tickets) est incomplet.
          Consultez les logs serveur (« Effacement incomplet ») et relancez l’effacement manuellement.
        </div>
      )}

      {(dataError || linksError || !authUsers) && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {dataError
            ? 'Impossible de charger la liste des utilisateurs : les données affichées sont incomplètes. Vérifiez que la migration 20261227_admin_aggregates est appliquée, puis rechargez la page.'
            : linksError
              ? 'Les copropriétés liées n’ont pas pu être chargées : les badges « Sans copro » peuvent être inexacts.'
              : 'Les suppressions programmées n’ont pas pu être vérifiées.'}
        </div>
      )}

      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 text-xs">
        <div className="flex items-center gap-1.5 flex-wrap">
          {([
            { key: 'all', label: 'Tous rôles' },
            { key: 'admin', label: 'Admins' },
            { key: 'syndic', label: 'Syndics' },
            { key: 'membre', label: 'Membres' },
          ] as const).map((item) => (
            <Link
              key={item.key}
              href={hrefWith({ role: item.key, page: '1' })}
              className={`px-2.5 py-1 rounded-full border font-medium ${roleFilter === item.key ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-gray-600 border-gray-200 hover:border-indigo-300'}`}
            >
              {item.label}
            </Link>
          ))}
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {([
            { key: 'all', label: 'Tous emails' },
            { key: 'yes', label: 'Vérifiés' },
            { key: 'no', label: 'Non vérifiés' },
          ] as const).map((item) => (
            <Link
              key={item.key}
              href={hrefWith({ verified: item.key, page: '1' })}
              className={`px-2.5 py-1 rounded-full border font-medium ${verifiedFilter === item.key ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-gray-600 border-gray-200 hover:border-emerald-300'}`}
            >
              {item.label}
            </Link>
          ))}

          {([
            { key: 'created:desc', label: 'Inscription recente' },
            { key: 'last_active:desc', label: 'Activite recente' },
            { key: 'tickets:desc', label: 'Tickets support' },
          ] as const).map((item) => {
            const [nextSort, nextOrder] = item.key.split(':');
            const active = sortBy === nextSort && sortOrder === nextOrder;
            return (
              <Link
                key={item.key}
                href={hrefWith({ sort: nextSort, order: nextOrder, page: '1' })}
                className={`px-2.5 py-1 rounded-full border font-medium ${active ? 'bg-gray-800 text-white border-gray-800' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-400'}`}
              >
                {item.label}
              </Link>
            );
          })}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-sm font-semibold text-slate-800">
              {hasActiveFilters ? 'Vue d’analyse filtrée' : 'Vue globale des comptes'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {total} résultat(s){kpiData ? ` · sur l’ensemble des comptes : ${kpiData.inactive_30d} inactif(s) depuis 30 jours ou plus, ${kpiData.ticket_users} avec un ticket ouvert` : ''}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="rounded-full bg-white px-2 py-1 text-slate-600 border border-slate-200">
              Tri : {sortBy === 'last_active' ? 'activité' : sortBy === 'tickets' ? 'tickets support' : 'inscription'}
            </span>
          </div>
        </div>
      </div>

      {/* ── KPIs ── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {kpis.map(({ label, value, sub, color, Icon }) => (
          <AdminStatCard key={label} label={label} value={value} sub={sub} color={color} icon={Icon} />
        ))}
      </div>

      {/* ── Table unifiée ── */}
      <BulkSelectionProvider key={currentListHref}>
      <BulkActionBar kind="resend-confirmation" selectableIds={pagedUsers.filter((u) => !u.email_confirmed_at).map((u) => u.id)} />

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
        <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 flex items-center justify-between gap-3">
          <p className="text-sm font-semibold text-gray-700">
            {query || roleFilter !== 'all' || verifiedFilter !== 'all'
              ? `${total} résultat(s) sur ${allAccounts} comptes`
              : `${total} comptes, admins compris`}
          </p>
          <AdminExportLink
            resource="users"
            params={{ q: query, role: roleFilter, verified: verifiedFilter, sort: sortBy, order: sortOrder }}
          />
        </div>
        <table className="w-full min-w-[900px] text-sm">
          <thead>
            <tr className="border-b border-gray-100">
              <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Utilisateur</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide hidden sm:table-cell">Rôle</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Statut / alertes</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide hidden md:table-cell">Dernière visite</th>
              <th className="px-4 py-3 w-10" />
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {pagedUsers.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-sm text-gray-400">
                  {dataError ? 'Liste indisponible' : q ? `Aucun résultat pour « ${q} »` : 'Aucun résultat'}
                </td>
              </tr>
            )}
            {pagedUsers.map((u) => {
              const emailKey = u.email?.toLowerCase() ?? '';
              const isMember = u.meta_role === 'copropriétaire';
              const isAdmin  = u.is_admin;
              const userRole: 'admin' | 'syndic' | 'membre' = isAdmin ? 'admin' : isMember ? 'membre' : 'syndic';

              const { managed, memberOnly } = splitLinkedCopros(
                coprosBySyndic[u.id] ?? [],
                [...(coprosByUserId[u.id] ?? []), ...(coprosByEmail[emailKey] ?? [])],
              );
              const linkedCopros = [
                ...managed.map((copro) => ({ ...copro, asMember: false })),
                ...memberOnly.map((copro) => ({ ...copro, asMember: true })),
              ];
              // La facturation ne concerne que les copropriétés que le compte gère.
              const hasActiveSubscription = managed.some((copro) => copro.plan === 'actif');
              const hasUnpaid = managed.some((copro) => copro.plan === 'passe_du');
              const hasCancelled = !hasActiveSubscription && managed.some((copro) => copro.plan === 'resilie');
              const hasTrialInProgress = managed.some((copro) => !copro.plan || copro.plan === 'essai');
              const otherRole = isMember ? (managed.length > 0 ? 'syndic' as const : null) : (memberOnly.length > 0 ? 'membre' as const : null);
              const lastVisit = lastVisitAt(u.last_active_at, u.last_sign_in_at);
              const inactivityBadge = userRole === 'admin' ? null : getInactivityBadge(lastVisit ?? u.created_at);
              const pendingDeletion = pendingDeletions.get(u.id);

              const avatarCls = userRole === 'admin'  ? 'bg-blue-100 text-blue-700'
                              : userRole === 'syndic' ? 'bg-indigo-100 text-indigo-700'
                              : 'bg-teal-100 text-teal-700';

              const tickets = u.tickets;

              return (
                <tr key={u.id} className="hover:bg-gray-50 transition-colors">

                  {/* Utilisateur */}
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      {!u.email_confirmed_at && <BulkCheckbox id={u.id} label={u.email ?? u.id} />}
                      <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${avatarCls}`}>
                        <span className="text-xs font-bold">{(u.email ?? '?')[0].toUpperCase()}</span>
                      </div>
                      <div className="min-w-0">
                        <Link
                          href={appendAdminFrom(`/admin/utilisateurs/${u.id}`, currentListHref)}
                          className="text-sm font-medium text-gray-800 truncate leading-tight hover:text-indigo-700 hover:underline"
                        >
                          {u.email}
                        </Link>
                        {u.full_name && (
                          <Link
                            href={appendAdminFrom(`/admin/utilisateurs/${u.id}`, currentListHref)}
                            className="block text-xs text-gray-400 truncate leading-tight hover:text-indigo-600 hover:underline"
                          >
                            {u.full_name}
                          </Link>
                        )}
                        <div className="mt-1 flex flex-wrap gap-1">
                          {linkedCopros.length === 0 ? (
                            <span className="inline-flex text-[11px] px-1.5 py-0.5 rounded border border-gray-200 bg-gray-50 text-gray-400">
                              Aucune copropriété liée
                            </span>
                          ) : (
                            <>
                              {linkedCopros.slice(0, 2).map((copro) => (
                                <Link
                                  key={copro.id}
                                  href={appendAdminFrom(`/admin/coproprietes/${copro.id}`, currentListHref)}
                                  title={copro.asMember ? 'Copropriétaire' : 'Syndic'}
                                  className={`inline-flex text-[11px] px-1.5 py-0.5 rounded border ${copro.asMember ? 'border-teal-200 bg-teal-50 text-teal-700 hover:bg-teal-100' : 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'}`}
                                >
                                  {copro.nom}
                                </Link>
                              ))}
                              {linkedCopros.length > 2 && (
                                <span className="inline-flex text-[11px] px-1.5 py-0.5 rounded border border-gray-200 bg-gray-50 text-gray-500">
                                  +{linkedCopros.length - 2}
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>

                  {/* Rôle */}
                  <td className="px-4 py-3 hidden sm:table-cell">
                    <div className="flex flex-col items-start gap-1">
                      <RoleBadge role={userRole} />
                      {otherRole && !isAdmin && <RoleBadge role={otherRole} />}
                    </div>
                  </td>

                  {/* Statut / alertes */}
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {u.suspended && (
                        <span className="inline-flex text-xs font-semibold text-red-700 bg-red-50 border border-red-300 rounded px-1.5 py-0.5">
                          Suspendu
                        </span>
                      )}

                      {pendingDeletion && (
                        <span className="inline-flex text-xs font-semibold text-red-700 bg-red-50 border border-red-300 rounded px-1.5 py-0.5">
                          Suppression le {formatAdminDate(pendingDeletion)}
                        </span>
                      )}

                      {hasUnpaid && (
                        <span className="inline-flex text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded px-1.5 py-0.5">
                          Impayé
                        </span>
                      )}

                      {hasCancelled && (
                        <span className="inline-flex text-xs text-orange-700 bg-orange-50 border border-orange-200 rounded px-1.5 py-0.5">
                          Résilié
                        </span>
                      )}

                      {u.email_confirmed_at ? (
                        <span className="inline-flex items-center gap-1 text-xs text-green-700 bg-green-50 border border-green-200 rounded px-1.5 py-0.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-green-500" />
                          Vérifié
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                          Email en attente
                        </span>
                      )}

                      {hasActiveSubscription && (
                        <span className="inline-flex items-center gap-1 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">
                          Abonnement actif
                        </span>
                      )}

                      {!hasActiveSubscription && hasTrialInProgress && (
                        <span className="inline-flex items-center gap-1 text-xs text-blue-700 bg-blue-50 border border-blue-200 rounded px-1.5 py-0.5">
                          Essai en cours
                        </span>
                      )}

                      {userRole !== 'admin' && linkedCopros.length === 0 && (
                        <span className="inline-flex items-center gap-1 text-xs text-gray-600 bg-gray-50 border border-gray-200 rounded px-1.5 py-0.5">
                          Sans copro
                        </span>
                      )}

                      {tickets > 0 && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium bg-orange-50 text-orange-700 border border-orange-200 rounded px-1.5 py-0.5">
                          <LifeBuoy size={10} />
                          {tickets} ticket{tickets > 1 ? 's' : ''}
                        </span>
                      )}

                      {inactivityBadge && (
                        <span className={`inline-flex items-center gap-1 text-xs border rounded px-1.5 py-0.5 ${inactivityBadge.className}`}>
                          {inactivityBadge.label}
                        </span>
                      )}
                    </div>
                  </td>

                  {/* Dernière visite */}
                  <td className="px-4 py-3 hidden md:table-cell">
                    <p className="text-xs font-medium text-gray-700 leading-tight">{lastVisit ? timeAgo(lastVisit) : 'Jamais connecté'}</p>
                    {lastVisit && <p className="text-[11px] text-gray-400 leading-tight">{formatAdminDate(lastVisit)}</p>}
                    <p className="text-[11px] text-gray-300 leading-tight">Inscrit le {formatAdminDate(u.created_at)}</p>
                  </td>

                  {/* Actions */}
                  <td className="px-4 py-3">
                    <AdminUserActions
                      userId={u.id}
                      userEmail={u.email ?? ''}
                      fullName={u.full_name}
                      isConfirmed={!!u.email_confirmed_at}
                      isSelf={u.id === user.id}
                      isAdmin={isAdmin}
                      isSuspended={u.suspended}
                      userRole={userRole}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      </BulkSelectionProvider>

      <AdminPagination
        currentPage={safePage}
        totalPages={totalPages}
        totalItems={total}
        pageSize={PAGE_SIZE}
        prevHref={hrefWith({ page: String(Math.max(1, safePage - 1)) })}
        nextHref={hrefWith({ page: String(Math.min(totalPages, safePage + 1)) })}
      />

    </div>
  );
}
