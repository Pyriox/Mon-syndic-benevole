// Facturation Stripe et usage du produit d'un compte, sur sa fiche.
import { Activity, CreditCard, ExternalLink } from 'lucide-react';
import { formatAdminCurrency, formatAdminDate } from '@/lib/admin-format';
import { loadDashboardStripe } from '@/lib/admin-stripe-cache';
import { summarizeAccountBilling } from '@/lib/admin-users';
import type { createAdminClient } from '@/lib/supabase/admin';
import { buildUsageReport, type UsageSession } from '../../analytics/usage';
import { fmtDuration } from '../../analytics/ui';
import { PlanBadge } from '../../AdminBadges';

export type ManagedCopro = {
  id: string;
  nom: string;
  plan: string | null;
  plan_id: string | null;
  plan_period_end: string | null;
  plan_cancel_at_period_end: boolean | null;
  stripe_customer_id: string | null;
};

const DAY_MS = 86_400_000;
const CONTENT = [
  ['lots', 'Lots'],
  ['coproprietaires', 'Copropriétaires'],
  ['assemblees_generales', 'Assemblées'],
  ['appels_de_fonds', 'Appels de fonds'],
] as const;

function Figure({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
      <p className="text-gray-500">{label}</p>
      <p className="mt-0.5 font-semibold text-gray-800">{value}</p>
    </div>
  );
}

export default async function AccountActivity({ admin, userId, copros, coprosFailed }: {
  admin: ReturnType<typeof createAdminClient>;
  userId: string;
  copros: ManagedCopro[];
  coprosFailed: boolean;
}) {
  const nowMs = new Date().getTime();
  const coproIds = copros.map((copro) => copro.id);
  const [stripe, sessions, ...counts] = await Promise.all([
    loadDashboardStripe(),
    admin.from('user_sessions')
      .select('started_at, last_activity_at, user_id')
      .eq('user_id', userId)
      .gte('started_at', new Date(nowMs - 60 * DAY_MS).toISOString())
      .order('started_at', { ascending: false })
      .limit(1000),
    ...CONTENT.map(([table]) => (coproIds.length > 0
      ? admin.from(table).select('id', { count: 'exact', head: true }).in('copropriete_id', coproIds)
      : Promise.resolve({ count: 0, error: null }))),
  ]);

  const billing = stripe && !coprosFailed
    ? summarizeAccountBilling(stripe, userId, copros.map((copro) => copro.stripe_customer_id))
    : null;
  const rows = (sessions.data ?? []) as UsageSession[];
  const usage = sessions.error ? null : buildUsageReport({ sessions: rows, adminUserIds: new Set(), nowMs, days: 30 });
  const activeDays = new Set(rows
    .filter((row) => row.started_at && Date.parse(row.started_at) >= nowMs - 30 * DAY_MS)
    .map((row) => new Date(row.started_at as string).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' }))).size;

  return (
    <div className="grid lg:grid-cols-2 gap-6">
      <section className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden text-xs">
        <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 flex items-center gap-2">
          <CreditCard size={14} className="text-gray-500" />
          <h2 className="text-sm font-semibold text-gray-800">Facturation</h2>
        </div>
        <div className="space-y-3 p-4">
          {!billing && <p role="alert" className="text-red-700">Données de facturation indisponibles.</p>}
          {billing && billing.customerIds.length === 0 && <p className="text-gray-500">Aucun client Stripe pour ce compte.</p>}
          {billing && billing.customerIds.length > 0 && (
            <>
              <div className="grid grid-cols-3 gap-2">
                <Figure label="MRR" value={formatAdminCurrency(billing.mrr)} />
                <Figure label="Encaissé (24 mois)" value={formatAdminCurrency(billing.paidTotal)} />
                <Figure label="Dernier paiement" value={billing.lastPaidAt ? formatAdminDate(new Date(billing.lastPaidAt * 1000).toISOString()) : 'Aucun'} />
              </div>
              {billing.unpaid.map((invoice) => (
                <p key={invoice.id} className="font-semibold text-red-700">
                  Facture à régler : {formatAdminCurrency(invoice.amountDue)}
                  {invoice.url && <a href={invoice.url} target="_blank" rel="noopener noreferrer" className="ml-1.5 underline">voir</a>}
                </p>
              ))}
              <div className="flex flex-wrap gap-2">
                {billing.customerIds.map((customerId) => (
                  <a key={customerId} href={`https://dashboard.stripe.com/customers/${customerId}`} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-indigo-600 hover:underline">
                    Ouvrir dans Stripe <ExternalLink size={11} />
                  </a>
                ))}
              </div>
            </>
          )}
          {copros.length > 0 && (
            <ul className="divide-y divide-gray-100 border-t border-gray-100">
              {copros.map((copro) => (
                <li key={copro.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-gray-800">{copro.nom}</p>
                    {copro.plan_period_end && (
                      <p className="text-gray-500">
                        {copro.plan_cancel_at_period_end ? 'Résiliation le' : 'Échéance le'} {formatAdminDate(copro.plan_period_end)}
                      </p>
                    )}
                  </div>
                  <PlanBadge plan={copro.plan} planId={copro.plan_id} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden text-xs">
        <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 flex items-center gap-2">
          <Activity size={14} className="text-gray-500" />
          <h2 className="text-sm font-semibold text-gray-800">Usage</h2>
        </div>
        <div className="space-y-3 p-4">
          <div className="grid grid-cols-3 gap-2">
            <Figure label="Sessions (30 j)" value={usage ? `${usage.sessions.current} (avant : ${usage.sessions.previous})` : '—'} />
            <Figure label="Jours actifs (30 j)" value={usage ? activeDays : '—'} />
            <Figure label="Durée moy. session" value={fmtDuration(usage?.avgSessionMinutes ?? null)} />
          </div>
          {coproIds.length > 0 && (
            <>
              <p className="text-gray-500">Contenu de ses copropriétés gérées</p>
              <div className="grid grid-cols-4 gap-2">
                {CONTENT.map(([table, label], index) => (
                  <Figure key={table} label={label} value={counts[index].error ? '—' : counts[index].count ?? 0} />
                ))}
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
