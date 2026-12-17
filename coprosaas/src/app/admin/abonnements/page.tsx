import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CreditCard, TrendingUp, Banknote, BarChart3, Clock, CheckCircle2, XCircle, ExternalLink } from 'lucide-react';
import { isAdminUser } from '@/lib/admin-config';
import { ADMIN_MRR_PRICES, ADMIN_ARR_PRICES, buildEstimatedRevenueMetrics } from '@/lib/admin-dashboard';
import { formatAdminCurrency, formatAdminDate } from '@/lib/admin-format';
import { filterVisibleStripeCharges } from '@/lib/admin-date';
import { fetchSubscriptionLabelsByPaymentIntent } from '@/lib/admin-stripe-charges';
import { selectAll } from '@/lib/admin-query';
import { stripe } from '@/lib/stripe';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { PlanBadge } from '../AdminBadges';

type CoproRow = {
  id: string;
  nom: string;
  plan: string | null;
  plan_id: string | null;
  stripe_customer_id: string | null;
  plan_period_end: string | null;
  syndic_id: string | null;
};

type StripeCharge = {
  id: string;
  amount: number;
  status: string;
  created: number;
  customerId: string | null;
  description: string | null;
  paymentIntentId: string | null;
  subscriptionLabel: string | null;
};

const PLAN_CARDS = [
  { id: 'essentiel', label: 'Essentiel', color: 'bg-blue-500', textColor: 'text-blue-700' },
  { id: 'confort', label: 'Confort', color: 'bg-indigo-500', textColor: 'text-indigo-700' },
  { id: 'illimite', label: 'Illimité', color: 'bg-purple-500', textColor: 'text-purple-700' },
] as const;

export default async function AdminAbonnementsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !(await isAdminUser(user.id, supabase))) redirect('/dashboard');

  const admin = createAdminClient();

  const [{ data: allCopros }, { data: adminUsersRows }, { data: coproAddons }] = await Promise.all([
    selectAll<CoproRow>((from, to) =>
      admin
        .from('coproprietes')
        .select('id, nom, plan, plan_id, stripe_customer_id, plan_period_end, syndic_id')
        .order('id')
        .range(from, to),
    ),
    admin.from('admin_users').select('user_id'),
    selectAll<{ copropriete_id: string; addon_key: string; status: string; current_period_end: string | null; cancel_at_period_end: boolean | null }>(
      (from, to) =>
        admin
          .from('copro_addons')
          .select('copropriete_id, addon_key, status, current_period_end, cancel_at_period_end')
          .eq('addon_key', 'charges_speciales')
          .order('copropriete_id')
          .range(from, to),
    ),
  ]);

  const adminUserIds = new Set((adminUsersRows ?? []).map((r: { user_id: string }) => r.user_id));
  // Les copropriétés des comptes admin ne comptent pas dans les métriques (même règle que le dashboard).
  const copros = allCopros.filter((c) => !c.syndic_id || !adminUserIds.has(c.syndic_id));
  const realCoproIds = new Set(copros.map((c) => c.id));

  const nbActifs = copros.filter((c) => c.plan === 'actif').length;
  const nbEssai = copros.filter((c) => !c.plan || c.plan === 'essai').length;
  const nbInactif = copros.filter((c) => c.plan === 'inactif').length;
  const nbPasseDu = copros.filter((c) => c.plan === 'passe_du').length;

  const planBreakdown: Record<string, number> = { essentiel: 0, confort: 0, illimite: 0 };
  for (const c of copros) {
    if (c.plan === 'actif' && c.plan_id) planBreakdown[c.plan_id] = (planBreakdown[c.plan_id] ?? 0) + 1;
  }
  // Même calcul que le dashboard : abonnements + options.
  const revenue = buildEstimatedRevenueMetrics(
    planBreakdown,
    coproAddons.filter((addon) => realCoproIds.has(addon.copropriete_id)),
  );
  const conversionPct = copros.length > 0 ? Math.round((nbActifs / copros.length) * 100) : 0;

  const nowIso = new Date().toISOString();
  const in30d = new Date(Date.now() + 30 * 86400000).toISOString();
  const upcomingRenewals = copros.filter(
    (c) => c.plan === 'actif' && c.plan_period_end && c.plan_period_end >= nowIso && c.plan_period_end <= in30d,
  );

  const customerToCopro: Record<string, string> = {};
  for (const c of allCopros) {
    if (c.stripe_customer_id) customerToCopro[c.stripe_customer_id] = c.nom;
  }

  let stripeCharges: StripeCharge[] = [];
  let stripeStatus: 'ok' | 'warning' = 'ok';
  let stripeStatusMessage = 'Données Stripe synchronisées en lecture seule.';
  try {
    const list = await stripe.charges.list({ limit: 50 });
    stripeCharges = filterVisibleStripeCharges(
      list.data.map((c) => ({
        id: c.id,
        amount: c.amount / 100,
        status: c.status,
        created: c.created,
        customerId: typeof c.customer === 'string' ? c.customer : null,
        description: c.description ?? null,
        paymentIntentId: typeof c.payment_intent === 'string' ? c.payment_intent : null,
        subscriptionLabel: null,
      })),
    );
    const subscriptionLabels = await fetchSubscriptionLabelsByPaymentIntent(
      stripe,
      stripeCharges.flatMap((c) => (c.paymentIntentId ? [c.paymentIntentId] : [])),
    );
    stripeCharges = stripeCharges.map((c) => ({
      ...c,
      subscriptionLabel: c.paymentIntentId ? (subscriptionLabels[c.paymentIntentId] ?? null) : null,
    }));
    if (stripeCharges.length === 0) {
      stripeStatus = 'warning';
      stripeStatusMessage =
        'Aucun paiement Stripe récent trouvé. Les chiffres affichés viennent surtout des plans internes.';
    }
  } catch (error) {
    stripeStatus = 'warning';
    stripeStatusMessage = `Stripe indisponible : ${error instanceof Error ? error.message : 'erreur inconnue'}. Les KPI financiers restent visibles via les plans internes.`;
  }

  const kpis: { label: string; value: string | number; sub: string; icon: React.ElementType; color: string }[] = [
    {
      label: 'ARR',
      value: formatAdminCurrency(revenue.totalArr),
      sub: `MRR : ${formatAdminCurrency(revenue.totalMrr)} · abonnements + options`,
      icon: Banknote,
      color: 'bg-emerald-100 text-emerald-600',
    },
    {
      label: 'Abonnés actifs',
      value: nbActifs,
      sub: `taux conv. ${conversionPct} %`,
      icon: CreditCard,
      color: 'bg-blue-100 text-blue-600',
    },
    {
      label: 'Trials',
      value: nbEssai,
      sub: 'Essai gratuit',
      icon: TrendingUp,
      color: 'bg-amber-100 text-amber-600',
    },
    {
      label: 'Impayés/Inactifs',
      value: nbPasseDu + nbInactif,
      sub: `${nbPasseDu} impayés · ${nbInactif} inactifs`,
      icon: BarChart3,
      color: nbPasseDu > 0 ? 'bg-red-100 text-red-600' : 'bg-gray-100 text-gray-400',
    },
  ];

  const statusLinks = [
    { href: '/admin/coproprietes?plan=actif', label: 'Abonnés actifs', count: nbActifs, link: 'border-green-200 bg-green-50 text-green-800 hover:bg-green-100', dot: 'bg-green-500', value: 'text-green-600' },
    { href: '/admin/coproprietes?plan=essai', label: 'En essai', count: nbEssai, link: 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100', dot: 'bg-amber-500', value: 'text-amber-700' },
    { href: '/admin/coproprietes?plan=passe_du', label: 'Impayés', count: nbPasseDu, link: 'border-red-200 bg-red-50 text-red-800 hover:bg-red-100', dot: 'bg-red-500', value: 'text-red-700' },
    { href: '/admin/coproprietes?plan=inactif', label: 'Inactifs', count: nbInactif, link: 'border-gray-200 bg-gray-50 text-gray-600 hover:bg-gray-100', dot: 'bg-gray-400', value: 'text-gray-500' },
  ];

  return (
    <div className="space-y-8 pb-16">
      <div>
        <h1 className="text-xl font-bold text-gray-900">Abonnements & revenus</h1>
        <p className="text-sm text-gray-500 mt-1">
          Données Supabase + Stripe. Les modifications d&apos;abonnement se font directement dans Stripe.
        </p>
      </div>

      <div
        className={`rounded-xl border px-4 py-3 text-sm ${stripeStatus === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`}
      >
        {stripeStatusMessage}
      </div>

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

      <div className="grid md:grid-cols-2 gap-6">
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
                    <div className="flex items-center gap-3">
                      <span className="text-xs text-gray-400">{formatAdminCurrency(nb * (ADMIN_ARR_PRICES[id] ?? 0))}/an</span>
                      <span className="font-bold text-gray-800">{nb}</span>
                    </div>
                  </div>
                  <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                    <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.min(pct, 100)}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-4 pt-4 border-t border-gray-100 grid grid-cols-4 gap-2 text-center text-xs">
            <div>
              <p className="font-bold text-amber-700">{nbEssai}</p>
              <p className="text-amber-600">Essai</p>
            </div>
            <div>
              <p className="font-bold text-green-700">{nbActifs}</p>
              <p className="text-green-600">Actifs</p>
            </div>
            <div>
              <p className="font-bold text-gray-500">{nbInactif}</p>
              <p className="text-gray-500">Inactifs</p>
            </div>
            <div>
              <p className="font-bold text-red-600">{nbPasseDu}</p>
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
            <p className="text-sm text-gray-500 py-4 text-center">Aucun renouvellement imminent</p>
          ) : (
            <div className="space-y-2">
              {upcomingRenewals.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between bg-amber-50 border border-amber-100 rounded-lg px-3 py-2"
                >
                  <div>
                    <p className="text-sm font-medium text-gray-800">{c.nom}</p>
                    <PlanBadge plan={c.plan} planId={c.plan_id} />
                  </div>
                  <p className="text-xs font-semibold text-amber-700">{formatAdminDate(c.plan_period_end)}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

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
              <span className={`ml-1 font-bold ${value}`}>{count}</span>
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
            <p className="text-sm text-gray-400">Aucun paiement ou Stripe non configuré</p>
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
                  const isFailed = ch.status === 'failed';
                  const isOk = ch.status === 'succeeded';
                  return (
                    <tr key={ch.id} className={`hover:bg-gray-50 transition-colors ${isFailed ? 'bg-red-50/40' : ''}`}>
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
                        <span className={`text-sm font-bold ${isFailed ? 'text-red-600' : 'text-gray-800'}`}>
                          {formatAdminCurrency(ch.amount)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-500 hidden lg:table-cell">
                        {new Date(ch.created * 1000).toLocaleDateString('fr-FR', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </td>
                      <td className="px-4 py-3">
                        {isOk ? (
                          <span className="flex items-center gap-1 text-xs font-medium text-green-600">
                            <CheckCircle2 size={12} /> Réussi
                          </span>
                        ) : isFailed ? (
                          <span className="flex items-center gap-1 text-xs font-medium text-red-600">
                            <XCircle size={12} /> Échoué
                          </span>
                        ) : (
                          <span className="text-xs text-gray-400">{ch.status}</span>
                        )}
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
