import Link from 'next/link';
import { CreditCard, TrendingUp, Banknote, BarChart3, Clock, CheckCircle2, XCircle, ExternalLink } from 'lucide-react';
import { requireAdminPage } from '@/lib/admin-page';
import { adminExclusions, ADMIN_MRR_PRICES, classifyDeadlines, computeSubscriptionStats, findOrphanSubscriptions } from '@/lib/admin-dashboard';
import { formatAdminCurrency, formatAdminDate } from '@/lib/admin-format';
import { appendAdminFrom } from '@/lib/admin-list-params';
import { formatStripeFetchedAt, getCachedRecentStripeCharges, loadDashboardStripe } from '@/lib/admin-stripe-cache';
import { describeCharge } from '@/lib/admin-stripe-charges';
import { findCoproSubscription, findPlanMismatches } from '@/lib/admin-subscriptions';
import { selectAll } from '@/lib/admin-query';
import { hasAddonAccess } from '@/lib/subscription';
import { PlanBadge } from '../AdminBadges';
import {
  PlanMismatches, ScheduledCancellations, SUBSCRIPTION_STATUS_LABELS, SubscriberTable, UnpaidInvoices,
} from './SubscriptionSections';

type AddonRow = {
  copropriete_id: string;
  addon_key: string;
  status: string;
  current_period_end: string | null;
  cancel_at_period_end: boolean | null;
};

type CoproRow = {
  id: string;
  nom: string;
  plan: string | null;
  plan_id: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  plan_period_end: string | null;
  plan_cancel_at_period_end: boolean | null;
  syndic_id: string | null;
};

const CHARGE_TONES = { green: 'text-green-600', amber: 'text-amber-700', red: 'text-red-600', gray: 'text-gray-500' } as const;

const PLAN_CARDS = [
  { id: 'essentiel', label: 'Essentiel', color: 'bg-blue-500', textColor: 'text-blue-700' },
  { id: 'confort', label: 'Confort', color: 'bg-indigo-500', textColor: 'text-indigo-700' },
  { id: 'illimite', label: 'Illimité', color: 'bg-purple-500', textColor: 'text-purple-700' },
] as const;

export default async function AdminAbonnementsPage() {
  const { admin } = await requireAdminPage();

  const [{ data: allCopros, error: coprosError }, { data: adminUsersRows, error: adminsError }, stripeBilling, addons] = await Promise.all([
    selectAll<CoproRow>((from, to) =>
      admin
        .from('coproprietes')
        .select('id, nom, plan, plan_id, stripe_customer_id, stripe_subscription_id, plan_period_end, plan_cancel_at_period_end, syndic_id')
        .order('id')
        .range(from, to),
    ),
    admin.from('admin_users').select('user_id'),
    loadDashboardStripe(),
    selectAll<AddonRow>((from, to) =>
      admin
        .from('copro_addons')
        .select('copropriete_id, addon_key, status, current_period_end, cancel_at_period_end')
        .eq('addon_key', 'charges_speciales')
        .order('copropriete_id')
        .range(from, to),
    ),
  ]);

  const adminUserIds = new Set((adminUsersRows ?? []).map((r: { user_id: string }) => r.user_id));
  // Sans les deux listes, aucun compteur de la base n'est fiable : « — » plutôt que zéro.
  const dbOk = !coprosError && !adminsError;
  // Les copropriétés des comptes admin ne comptent pas dans les métriques (même règle que le dashboard).
  const copros = dbOk ? allCopros.filter((c) => !c.syndic_id || !adminUserIds.has(c.syndic_id)) : [];
  const orDash = (value: number) => (dbOk ? value : '—');

  const nbActifs = copros.filter((c) => c.plan === 'actif').length;
  const nbEssai = copros.filter((c) => !c.plan || c.plan === 'essai').length;
  const nbInactif = copros.filter((c) => c.plan === 'inactif').length;
  const nbPasseDu = copros.filter((c) => c.plan === 'passe_du').length;
  const nbResilie = copros.filter((c) => c.plan === 'resilie').length;

  const planBreakdown: Record<string, number> = { essentiel: 0, confort: 0, illimite: 0 };
  for (const c of copros) {
    if (c.plan === 'actif' && c.plan_id) planBreakdown[c.plan_id] = (planBreakdown[c.plan_id] ?? 0) + 1;
  }
  // Même définition que le dashboard : sans syndic, une copropriété ne peut pas s'abonner.
  const withSyndic = copros.filter((c) => c.syndic_id);
  const subscribedPct = withSyndic.length > 0
    ? Math.round((withSyndic.filter((c) => c.plan === 'actif').length / withSyndic.length) * 100)
    : 0;

  const now = new Date();
  // Même MRR que le dashboard et Analytics.
  const mrr = stripeBilling && dbOk
    ? computeSubscriptionStats(stripeBilling.subscriptions, stripeBilling.invoices, { ...adminExclusions(adminUserIds, allCopros), now }).mrr
    : null;
  const coproById = new Map(copros.map((c) => [c.id, c]));
  const deadlines = classifyDeadlines(copros, now, { renewalDays: 30 });
  const upcomingRenewals = deadlines.renewals;

  const addonCoproIds = new Set(addons.data.filter((addon) => hasAddonAccess(addon, now.toISOString())).map((addon) => addon.copropriete_id));
  const addonCount = copros.filter((c) => addonCoproIds.has(c.id)).length;

  const exclusions = adminExclusions(adminUserIds, allCopros);
  const coproByCustomer = new Map(allCopros.flatMap((c) => (c.stripe_customer_id ? [[c.stripe_customer_id, c] as const] : [])));
  const unpaidRows = stripeBilling && dbOk
    ? stripeBilling.unpaid
      .filter((invoice) => !(invoice.customerId && exclusions.excludedCustomerIds.has(invoice.customerId)))
      .map((invoice) => {
        const copro = invoice.customerId ? coproByCustomer.get(invoice.customerId) : undefined;
        return { ...invoice, coproId: copro?.id ?? null, coproName: copro?.nom ?? null };
      })
    : null;
  const mismatches = stripeBilling && dbOk ? findPlanMismatches(copros, stripeBilling.subscriptions, now) : [];

  const subscribed = stripeBilling && dbOk
    ? copros.flatMap((copro) => {
      const sub = findCoproSubscription(copro, stripeBilling.subscriptions);
      return sub ? [{ copro, sub }] : [];
    })
    : null;
  const syndicIds = [...new Set((subscribed ?? []).flatMap(({ copro }) => (copro.syndic_id ? [copro.syndic_id] : [])))];
  const { data: profiles } = syndicIds.length > 0
    ? await admin.from('profiles').select('id, full_name, email').in('id', syndicIds)
    : { data: [] };
  const syndicNames = new Map((profiles ?? []).map((p) => [p.id as string, (p.full_name || p.email) as string | null]));
  const subscriberRows = subscribed
    ?.map(({ copro, sub }) => ({
      coproId: copro.id,
      coproName: copro.nom,
      planId: copro.plan_id,
      syndicId: copro.syndic_id,
      syndicName: copro.syndic_id ? syndicNames.get(copro.syndic_id) ?? null : null,
      hasAddon: addonCoproIds.has(copro.id),
      status: sub.status,
      yearlyAmount: sub.monthlyAmount * 12,
      nextDate: copro.plan_period_end,
      ending: !!copro.plan_cancel_at_period_end,
      subscriptionId: sub.id,
    }))
    .sort((a, b) => (a.nextDate ?? '9999').localeCompare(b.nextDate ?? '9999')) ?? null;

  // Sans la liste complète des copropriétés, tout abonnement paraîtrait orphelin : on ne conclut pas.
  const orphanSubscriptions = stripeBilling && !coprosError
    ? findOrphanSubscriptions(stripeBilling.subscriptions, allCopros)
    : null;

  const customerToCopro: Record<string, string> = {};
  for (const c of allCopros) {
    if (c.stripe_customer_id) customerToCopro[c.stripe_customer_id] = c.nom;
  }

  let recent: Awaited<ReturnType<typeof getCachedRecentStripeCharges>> | null = null;
  try {
    recent = await getCachedRecentStripeCharges();
  } catch (error) {
    console.error('[admin/abonnements] Paiements Stripe indisponibles :', error);
  }
  const stripeCharges = recent?.charges ?? [];

  const unavailable = [
    dbOk ? null : 'copropriétés',
    stripeBilling ? null : 'abonnements Stripe',
    recent ? null : 'paiements Stripe',
    addons.error ? 'options' : null,
  ].filter(Boolean) as string[];
  // La plus ancienne des deux lectures : ne pas annoncer des données plus fraîches qu'elles ne sont.
  const fetchedAt = [stripeBilling?.fetchedAt, recent?.fetchedAt].filter((value): value is string => !!value).sort()[0];

  const kpis: { label: string; value: string | number; sub: string; icon: React.ElementType; color: string }[] = [
    {
      label: 'ARR',
      value: mrr === null ? '—' : formatAdminCurrency(mrr * 12),
      sub: mrr === null ? 'Indisponible' : `MRR : ${formatAdminCurrency(mrr)} · remises déduites`,
      icon: Banknote,
      color: 'bg-emerald-100 text-emerald-600',
    },
    {
      label: 'Abonnés actifs',
      value: orDash(nbActifs),
      sub: dbOk ? `${subscribedPct} % des copropriétés avec syndic` : 'Indisponible',
      icon: CreditCard,
      color: 'bg-blue-100 text-blue-600',
    },
    {
      label: 'Essais',
      value: orDash(nbEssai),
      sub: 'Essai gratuit',
      icon: TrendingUp,
      color: 'bg-amber-100 text-amber-600',
    },
    {
      label: 'Impayés',
      value: orDash(nbPasseDu),
      sub: dbOk ? `À part : ${nbInactif} sans abonnement · ${nbResilie} résiliées` : 'Indisponible',
      icon: BarChart3,
      color: nbPasseDu > 0 ? 'bg-red-100 text-red-600' : 'bg-gray-100 text-gray-400',
    },
  ];

  const statusLinks = [
    { href: '/admin/coproprietes?plan=actif', label: 'Abonnés actifs', count: nbActifs, link: 'border-green-200 bg-green-50 text-green-800 hover:bg-green-100', dot: 'bg-green-500', value: 'text-green-600' },
    { href: '/admin/coproprietes?plan=essai', label: 'En essai', count: nbEssai, link: 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100', dot: 'bg-amber-500', value: 'text-amber-700' },
    { href: '/admin/coproprietes?plan=passe_du', label: 'Impayés', count: nbPasseDu, link: 'border-red-200 bg-red-50 text-red-800 hover:bg-red-100', dot: 'bg-red-500', value: 'text-red-700' },
    { href: '/admin/coproprietes?plan=inactif', label: 'Inactifs', count: nbInactif, link: 'border-gray-200 bg-gray-50 text-gray-600 hover:bg-gray-100', dot: 'bg-gray-400', value: 'text-gray-500' },
    { href: '/admin/coproprietes?plan=resilie', label: 'Résiliées', count: nbResilie, link: 'border-orange-200 bg-orange-50 text-orange-800 hover:bg-orange-100', dot: 'bg-orange-500', value: 'text-orange-700' },
  ];

  return (
    <div className="space-y-8 pb-16">
      <div>
        <h1 className="text-xl font-bold text-gray-900">Abonnements & revenus</h1>
        <p className="text-sm text-gray-500 mt-1">
          Données Supabase + Stripe. Les modifications d&apos;abonnement se font directement dans Stripe.
        </p>
      </div>

      {unavailable.length > 0 ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          Données indisponibles : {unavailable.join(', ')}. Les indicateurs concernés affichent « — » ; rechargez la page.
        </div>
      ) : fetchedAt && (
        <p className="text-xs text-gray-500">Données Stripe de {formatStripeFetchedAt(fetchedAt)}, actualisées au plus toutes les 5 min.</p>
      )}

      {orphanSubscriptions === null ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Abonnements sans copropriété : vérification impossible, données indisponibles.
        </p>
      ) : orphanSubscriptions.length === 0 ? (
        <p className="text-xs text-gray-500">Aucun abonnement Stripe sans copropriété.</p>
      ) : (
        <section role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4">
          <p className="text-sm font-semibold text-red-800">
            {orphanSubscriptions.length} abonnement{orphanSubscriptions.length > 1 ? 's' : ''} sans copropriété
          </p>
          <p className="mt-1 text-xs text-red-700">
            Ils peuvent encore prélever un client pour une copropriété qui n&apos;existe plus. Vérifiez chacun dans Stripe avant de le résilier.
          </p>
          <ul className="mt-3 divide-y divide-red-100 text-xs">
            {orphanSubscriptions.map((sub) => (
              <li key={sub.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-gray-700">
                  <strong>{SUBSCRIPTION_STATUS_LABELS[sub.status] ?? sub.status}</strong>
                  {' · '}{formatAdminCurrency(sub.monthlyAmount)}/mois
                  {' · '}depuis le {formatAdminDate(new Date(sub.created * 1000).toISOString())}
                </span>
                <span className="flex items-center gap-3">
                  {sub.userId && (
                    <Link href={`/admin/utilisateurs/${sub.userId}`} className="font-medium text-indigo-600 hover:underline">
                      Voir le compte
                    </Link>
                  )}
                  <a
                    href={`https://dashboard.stripe.com/subscriptions/${sub.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:underline"
                  >
                    Ouvrir dans Stripe <ExternalLink size={11} />
                  </a>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {kpis.map(({ label, value, sub, icon: Icon, color }) => (
          <div key={label} className="bg-white rounded-xl border border-gray-200 shadow-sm p-5 flex items-start gap-4">
            <div className={`p-3 rounded-xl ${color} shrink-0`}>
              <Icon size={18} />
            </div>
            <div>
              <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">{label}</p>
              <p className="text-2xl font-bold text-gray-900 mt-0.5">{value}</p>
              <p className="text-xs text-gray-400">{sub}</p>
            </div>
          </div>
        ))}
      </div>

      <PlanMismatches rows={mismatches} />
      <UnpaidInvoices rows={unpaidRows} />

      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
          <p className="text-sm font-semibold text-gray-800 mb-4">Répartition des plans actifs</p>
          <div className="space-y-4">
            {PLAN_CARDS.map(({ id, label, color, textColor }) => {
              const nb = planBreakdown[id] ?? 0;
              const pct = nbActifs > 0 ? Math.round((nb / nbActifs) * 100) : 0;
              return (
                <div key={id}>
                  <div className="flex items-center justify-between text-sm mb-1.5">
                    <div className="flex items-center gap-2">
                      <div className={`w-2.5 h-2.5 rounded-full ${color}`} />
                      <span className={`font-semibold ${textColor}`}>{label}</span>
                      <span className="text-gray-400 text-xs">· {formatAdminCurrency(ADMIN_MRR_PRICES[id] ?? 0)}/mois</span>
                    </div>
                    <span className="font-bold text-gray-800">{orDash(nb)}</span>
                  </div>
                  <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                    <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.min(pct, 100)}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
          {!addons.error && dbOk && (
            <p className="mt-3 text-xs text-gray-500">{addonCount} avec l’option Charges spéciales</p>
          )}
          <div className="mt-4 pt-4 border-t border-gray-100 grid grid-cols-4 gap-2 text-center text-xs">
            <div>
              <p className="font-bold text-amber-700">{orDash(nbEssai)}</p>
              <p className="text-amber-600">Essai</p>
            </div>
            <div>
              <p className="font-bold text-green-700">{orDash(nbActifs)}</p>
              <p className="text-green-600">Actifs</p>
            </div>
            <div>
              <p className="font-bold text-gray-500">{orDash(nbInactif)}</p>
              <p className="text-gray-500">Inactifs</p>
            </div>
            <div>
              <p className="font-bold text-red-600">{orDash(nbPasseDu)}</p>
              <p className="text-red-600">Impayés</p>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
          <p className="text-sm font-semibold text-gray-800 mb-4 flex items-center gap-2">
            <Clock size={14} className="text-amber-700" /> Renouvellements &lt;= 30 jours
            {upcomingRenewals.length > 0 && (
              <span className="ml-auto text-xs bg-amber-100 text-amber-700 rounded-full px-2 py-0.5 font-semibold">
                {upcomingRenewals.length}
              </span>
            )}
          </p>
          {upcomingRenewals.length === 0 ? (
            <p className="text-sm text-gray-500 py-4 text-center">{dbOk ? 'Aucun renouvellement imminent' : 'Liste indisponible'}</p>
          ) : (
            <div className="space-y-2">
              {upcomingRenewals.map((renewal) => (
                <Link
                  key={renewal.id}
                  href={appendAdminFrom(`/admin/coproprietes/${renewal.id}`, '/admin/abonnements')}
                  className="flex items-center justify-between bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 hover:bg-amber-100"
                >
                  <div>
                    <p className="text-sm font-medium text-gray-800">{renewal.nom}</p>
                    <PlanBadge plan="actif" planId={coproById.get(renewal.id)?.plan_id ?? null} />
                  </div>
                  <p className="text-xs font-semibold text-amber-700">{formatAdminDate(renewal.date)}</p>
                </Link>
              ))}
            </div>
          )}
        </div>

        <ScheduledCancellations rows={dbOk ? deadlines.cancellations : null} />
      </div>

      <SubscriberTable rows={subscriberRows} />

      <section>
        <p className="text-sm font-semibold text-gray-900 mb-3">Accéder par statut</p>
        <div className="flex flex-wrap gap-3">
          {statusLinks.map(({ href, label, count, link, dot, value }) => (
            <Link
              key={href}
              href={href}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors ${link}`}
            >
              <span className={`w-2 h-2 rounded-full shrink-0 ${dot}`} /> {label}{' '}
              <span className={`ml-1 font-bold ${value}`}>{orDash(count)}</span>
            </Link>
          ))}
        </div>
      </section>

      <section>
        <div className="flex items-center justify-between mb-3 gap-3">
          <div>
            <p className="text-sm font-semibold text-gray-900">Derniers paiements Stripe</p>
            <p className="text-xs text-gray-400">50 les plus récents — échecs masqués après 60 jours.</p>
          </div>
          <a
            href="https://dashboard.stripe.com/payments"
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-medium text-indigo-600 hover:text-indigo-800 flex items-center gap-1 shrink-0"
          >
            Voir tous <ExternalLink size={11} />
          </a>
        </div>
        {stripeCharges.length === 0 ? (
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-8 text-center">
            <p className="text-sm text-gray-400">{recent ? 'Aucun paiement récent' : 'Paiements indisponibles'}</p>
          </div>
        ) : (
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50">
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">ID Stripe</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide hidden md:table-cell">Copropriété</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Abonnement</th>
                  <th className="text-right px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Montant</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide hidden lg:table-cell">Date</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Statut</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {stripeCharges.map((ch) => {
                  const coproNom = ch.customerId ? (customerToCopro[ch.customerId] ?? null) : null;
                  const state = describeCharge(ch);
                  const StateIcon = state.tone === 'green' ? CheckCircle2 : state.tone === 'red' ? XCircle : Clock;
                  return (
                    <tr key={ch.id} className={`hover:bg-gray-50 transition-colors ${state.tone === 'red' ? 'bg-red-50/40' : ''}`}>
                      <td className="px-4 py-3">
                        <a
                          href={`https://dashboard.stripe.com/charges/${ch.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-mono text-indigo-500 hover:text-indigo-700"
                        >
                          {ch.id.slice(0, 18)}…
                        </a>
                        {ch.description && (
                          <p className="text-[10px] text-gray-400 truncate max-w-[140px]">{ch.description}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-600 hidden md:table-cell">
                        {coproNom ?? <span className="text-gray-300">—</span>}
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-700">
                        {ch.subscriptionLabel ?? <span className="text-gray-300">—</span>}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span className={`text-sm font-bold ${state.tone === 'red' ? 'text-red-600' : 'text-gray-800'} ${state.label === 'Remboursé' ? 'line-through' : ''}`}>
                          {formatAdminCurrency(ch.amount)}
                        </span>
                        {ch.amountRefunded > 0 && (
                          <p className="text-[11px] text-gray-500">{formatAdminCurrency(ch.amountRefunded)} remboursés</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-500 hidden lg:table-cell">
                        {new Date(ch.created * 1000).toLocaleDateString('fr-FR', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`flex items-center gap-1 text-xs font-medium ${CHARGE_TONES[state.tone]}`}>
                          <StateIcon size={12} /> {state.label}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
