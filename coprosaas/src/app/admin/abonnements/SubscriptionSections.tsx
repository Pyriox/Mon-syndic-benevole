// Blocs de /admin/abonnements : à encaisser, écarts avec Stripe, annulations, liste des abonnés.
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import type { CoproDeadline } from '@/lib/admin-dashboard';
import { formatAdminCurrency, formatAdminDate } from '@/lib/admin-format';
import { appendAdminFrom } from '@/lib/admin-list-params';
import { PlanBadge } from '../AdminBadges';
import AdminStripeSyncButton from '../AdminStripeSyncButton';

export const SUBSCRIPTION_STATUS_LABELS: Record<string, string> = {
  active: 'Actif',
  trialing: 'En essai',
  past_due: 'En retard de paiement',
  unpaid: 'Impayé',
  incomplete: 'Paiement incomplet',
  paused: 'En pause',
};

const PLAN_STATE_LABELS: Record<string, string> = {
  actif: 'Actif', essai: 'Essai', passe_du: 'Impayé', inactif: 'Inactif', resilie: 'Résilié',
};

const coproHref = (id: string) => appendAdminFrom(`/admin/coproprietes/${id}`, '/admin/abonnements');

export type UnpaidRow = {
  id: string;
  amountDue: number;
  created: number;
  url: string | null;
  coproId: string | null;
  coproName: string | null;
};

export function UnpaidInvoices({ rows }: { rows: UnpaidRow[] | null }) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-semibold text-gray-800">
        Factures à encaisser
        {rows && rows.length > 0 && (
          <span className="ml-2 text-red-600">{formatAdminCurrency(rows.reduce((sum, row) => sum + row.amountDue, 0))}</span>
        )}
      </p>
      {!rows ? <p className="mt-3 text-sm text-gray-500">Liste indisponible</p>
        : rows.length === 0 ? <p className="mt-3 text-sm text-gray-500">Aucune facture en attente.</p>
          : (
            <ul className="mt-3 divide-y divide-gray-100 text-sm">
              {rows.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  {row.coproId
                    ? <Link href={coproHref(row.coproId)} className="font-medium text-gray-800 hover:underline">{row.coproName}</Link>
                    : <span className="text-orange-600">Client sans copropriété</span>}
                  <span className="flex items-center gap-3 text-xs text-gray-500">
                    émise le {formatAdminDate(new Date(row.created * 1000).toISOString())}
                    <strong className="text-sm text-red-600">{formatAdminCurrency(row.amountDue)}</strong>
                    {row.url && (
                      <a href={row.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:underline">
                        Facture <ExternalLink size={11} />
                      </a>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
    </section>
  );
}

export function PlanMismatches({ rows }: {
  rows: Array<{ copro: { id: string; nom: string; plan: string | null }; expected: string | null }>;
}) {
  if (rows.length === 0) return null;
  return (
    <section role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4">
      <p className="text-sm font-semibold text-amber-900">
        {rows.length} écart{rows.length > 1 ? 's' : ''} entre la base et Stripe
      </p>
      <ul className="mt-2 divide-y divide-amber-100 text-xs">
        {rows.map(({ copro, expected }) => (
          <li key={copro.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="text-gray-700">
              <Link href={coproHref(copro.id)} className="font-semibold hover:underline">{copro.nom}</Link>
              {' : '}« {PLAN_STATE_LABELS[copro.plan ?? ''] ?? 'Sans plan'} » en base,{' '}
              {expected ? <>« {PLAN_STATE_LABELS[expected] ?? expected} » d’après Stripe</> : 'aucun abonnement en cours dans Stripe'}
            </span>
            <AdminStripeSyncButton coproId={copro.id} coproNom={copro.nom} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ScheduledCancellations({ rows }: { rows: CoproDeadline[] | null }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
      <p className="mb-4 text-sm font-semibold text-gray-800">
        Annulations prévues{rows && rows.length > 0 ? ` (${rows.length})` : ''}
      </p>
      {!rows ? <p className="py-4 text-center text-sm text-gray-500">Liste indisponible</p>
        : rows.length === 0 ? <p className="py-4 text-center text-sm text-gray-500">Aucune annulation prévue</p>
          : (
            <ul className="space-y-2">
              {rows.map((row) => (
                <li key={row.id}>
                  <Link href={coproHref(row.id)} className="flex items-center justify-between gap-3 rounded-lg border border-orange-100 bg-orange-50 px-3 py-2 hover:bg-orange-100">
                    <span className="text-sm font-medium text-gray-800">{row.nom}</span>
                    <span className="text-xs font-semibold text-orange-700">{formatAdminDate(row.date)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
    </div>
  );
}

export type SubscriberRow = {
  coproId: string;
  coproName: string;
  planId: string | null;
  syndicId: string | null;
  syndicName: string | null;
  hasAddon: boolean;
  status: string;
  yearlyAmount: number;
  nextDate: string | null;
  ending: boolean;
  subscriptionId: string;
};

export function SubscriberTable({ rows }: { rows: SubscriberRow[] | null }) {
  return (
    <section>
      <p className="mb-3 text-sm font-semibold text-gray-900">
        Abonnés et essais en cours{rows ? ` (${rows.length})` : ''}
      </p>
      {!rows ? <p className="text-sm text-gray-500">Liste indisponible</p>
        : rows.length === 0 ? <p className="text-sm text-gray-500">Aucun abonnement en cours.</p>
          : (
            <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="border-b border-gray-100 bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                    <th className="px-4 py-3">Copropriété</th>
                    <th className="px-4 py-3">Syndic</th>
                    <th className="px-4 py-3">Formule</th>
                    <th className="px-4 py-3 text-right">Par an</th>
                    <th className="px-4 py-3">Statut Stripe</th>
                    <th className="px-4 py-3">Échéance</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {rows.map((row) => (
                    <tr key={row.coproId} className="hover:bg-gray-50">
                      <td className="px-4 py-3">
                        <Link href={coproHref(row.coproId)} className="font-medium text-gray-800 hover:underline">{row.coproName}</Link>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {row.syndicId
                          ? <Link href={`/admin/utilisateurs/${row.syndicId}`} className="text-indigo-600 hover:underline">{row.syndicName ?? 'Voir le compte'}</Link>
                          : <span className="text-orange-600">Sans syndic</span>}
                      </td>
                      <td className="px-4 py-3">
                        <PlanBadge plan="actif" planId={row.planId} />
                        {row.hasAddon && <p className="mt-1 text-[11px] text-gray-500">+ Charges spéciales</p>}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-gray-800">{formatAdminCurrency(row.yearlyAmount)}</td>
                      <td className={`px-4 py-3 text-xs ${row.status === 'past_due' || row.status === 'unpaid' ? 'font-semibold text-red-600' : 'text-gray-600'}`}>
                        {SUBSCRIPTION_STATUS_LABELS[row.status] ?? row.status}
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-600">
                        {row.nextDate ? formatAdminDate(row.nextDate) : '—'}
                        {row.ending && <p className="text-orange-600">Ne sera pas reconduit</p>}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <a href={`https://dashboard.stripe.com/subscriptions/${row.subscriptionId}`} target="_blank" rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline">
                          Stripe <ExternalLink size={11} />
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
    </section>
  );
}
