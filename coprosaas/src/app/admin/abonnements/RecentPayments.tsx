// Derniers paiements Stripe : chargés à part pour ne pas retarder le reste de la page.
import { CheckCircle2, Clock, ExternalLink, XCircle } from 'lucide-react';
import Link from 'next/link';
import { formatAdminCurrency } from '@/lib/admin-format';
import { appendAdminFrom } from '@/lib/admin-list-params';
import { formatStripeFetchedAt, getCachedRecentStripeCharges } from '@/lib/admin-stripe-cache';
import { describeCharge } from '@/lib/admin-stripe-charges';

const TONES = { green: 'text-green-600', amber: 'text-amber-700', red: 'text-red-600', gray: 'text-gray-500' } as const;

export default async function RecentPayments({ coproByCustomer }: {
  coproByCustomer: Record<string, { id: string; nom: string }>;
}) {
  const recent = await getCachedRecentStripeCharges().catch((error) => {
    console.error('[admin/abonnements] Paiements Stripe indisponibles :', error);
    return null;
  });

  return (
    <section>
      <div className="flex items-center justify-between mb-3 gap-3">
        <div>
          <p className="text-sm font-semibold text-gray-900">Derniers paiements Stripe</p>
          <p className="text-xs text-gray-500">
            50 les plus récents, échecs masqués après 60 jours.
            {recent && ` Données de ${formatStripeFetchedAt(recent.fetchedAt)}.`}
          </p>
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

      {!recent || recent.charges.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-8 text-center">
          {recent
            ? <p className="text-sm text-gray-500">Aucun paiement récent</p>
            : <p role="alert" className="text-sm text-red-700">Paiements Stripe indisponibles.</p>}
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-gray-100 bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Copropriété</th>
                <th className="px-4 py-3">Abonnement</th>
                <th className="px-4 py-3 text-right">Montant</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {recent.charges.map((charge) => {
                const copro = charge.customerId ? coproByCustomer[charge.customerId] : undefined;
                const state = describeCharge(charge);
                const StateIcon = state.tone === 'green' ? CheckCircle2 : state.tone === 'red' ? XCircle : Clock;
                return (
                  <tr key={charge.id} className={`hover:bg-gray-50 transition-colors ${state.tone === 'red' ? 'bg-red-50/40' : ''}`}>
                    <td className="px-4 py-3 text-xs text-gray-500 whitespace-nowrap">
                      {new Date(charge.created * 1000).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Europe/Paris' })}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {copro
                        ? <Link href={appendAdminFrom(`/admin/coproprietes/${copro.id}`, '/admin/abonnements')} className="font-medium text-gray-800 hover:underline">{copro.nom}</Link>
                        : <span className="text-gray-400">{charge.description ?? '—'}</span>}
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-700">{charge.subscriptionLabel ?? <span className="text-gray-300">—</span>}</td>
                    <td className="px-4 py-3 text-right">
                      <span className={`text-sm font-bold ${state.tone === 'red' ? 'text-red-600' : 'text-gray-800'} ${state.label === 'Remboursé' ? 'line-through' : ''}`}>
                        {formatAdminCurrency(charge.amount)}
                      </span>
                      {charge.amountRefunded > 0 && (
                        <p className="text-[11px] text-gray-500">{formatAdminCurrency(charge.amountRefunded)} remboursés</p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`flex items-center gap-1 text-xs font-medium ${TONES[state.tone]}`}>
                        <StateIcon size={12} /> {state.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <a href={`https://dashboard.stripe.com/charges/${charge.id}`} target="_blank" rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline">
                        Stripe <ExternalLink size={11} />
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
