// Syndic, facturation et contenu d'une copropriété, sur sa fiche.
import { CreditCard, FolderOpen, UserCog } from 'lucide-react';
import Link from 'next/link';
import { formatAdminCurrency, formatAdminDate, formatAdminDateTime } from '@/lib/admin-format';
import { appendAdminFrom } from '@/lib/admin-list-params';
import { selectAll } from '@/lib/admin-query';
import { loadDashboardStripe } from '@/lib/admin-stripe-cache';
import { lastVisitAt, summarizeAccountBilling } from '@/lib/admin-users';
import type { createAdminClient } from '@/lib/supabase/admin';
import { LABELS_PRIORITE, LABELS_STATUT_INCIDENT } from '@/lib/utils';
import AdminImpersonate from '../../AdminImpersonate';
import AdminStripeSyncButton from '../../AdminStripeSyncButton';

function Card({ icon: Icon, title, children }: { icon: typeof UserCog; title: string; children: React.ReactNode }) {
  return (
    <section className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden text-xs">
      <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 flex items-center gap-2">
        <Icon size={14} className="text-gray-500" />
        <h2 className="text-sm font-semibold text-gray-800">{title}</h2>
      </div>
      <div className="space-y-2 p-4">{children}</div>
    </section>
  );
}

function Line({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <p className="flex items-baseline justify-between gap-3">
      <span className="text-gray-500">{label}</span>
      <span className="text-right font-semibold text-gray-800">{value}</span>
    </p>
  );
}

export default async function CoproOverview({ admin, coproId, coproNom, syndicId, declaredLots, stripeCustomerId, hasSubscription }: {
  admin: ReturnType<typeof createAdminClient>;
  coproId: string;
  coproNom: string;
  syndicId: string | null;
  declaredLots: number | null;
  stripeCustomerId: string | null;
  hasSubscription: boolean;
}) {
  const [stripe, syndic, lots, depenses, incidents] = await Promise.all([
    loadDashboardStripe(),
    syndicId
      ? Promise.all([
        admin.auth.admin.getUserById(syndicId),
        admin.from('profiles').select('full_name, last_active_at').eq('id', syndicId).maybeSingle(),
        admin.from('admin_users').select('user_id').eq('user_id', syndicId).maybeSingle(),
        admin.from('user_sessions').select('last_activity_at').eq('user_id', syndicId).order('last_activity_at', { ascending: false }).limit(1).maybeSingle(),
      ])
      : null,
    admin.from('lots').select('id', { count: 'exact', head: true }).eq('copropriete_id', coproId),
    selectAll<{ montant: number | null }>((from, to) => admin.from('depenses').select('montant').eq('copropriete_id', coproId).order('id').range(from, to)),
    admin.from('incidents')
      .select('id, titre, statut, priorite, date_declaration', { count: 'exact' })
      .eq('copropriete_id', coproId)
      .neq('statut', 'resolu')
      .order('date_declaration', { ascending: false })
      .limit(5),
  ]);

  const [userRes, profileRes, adminRes, sessionRes] = syndic ?? [];
  const user = userRes?.data.user ?? null;
  const profile = profileRes?.data as { full_name: string | null; last_active_at: string | null } | null | undefined;
  const lastSignal = [(sessionRes?.data as { last_activity_at: string } | null | undefined)?.last_activity_at, profile?.last_active_at]
    .filter((value): value is string => !!value)
    .sort()
    .at(-1) ?? null;
  const lastVisit = lastVisitAt(lastSignal, user?.last_sign_in_at);
  const isAdminAccount = !!adminRes?.data;

  // Seul le client Stripe de cette copropriété compte : pas les autres abonnements du syndic.
  const billing = stripe ? summarizeAccountBilling(stripe, '', [stripeCustomerId]) : null;
  const depensesTotal = depenses.data.reduce((sum, row) => sum + Number(row.montant ?? 0), 0);
  const openIncidents = (incidents.data ?? []) as Array<{ id: string; titre: string; statut: string; priorite: string | null; date_declaration: string | null }>;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
      <Card icon={UserCog} title="Syndic">
        {!syndicId && <p className="font-semibold text-orange-600">Aucun syndic lié</p>}
        {syndicId && !user && <p role="alert" className="text-red-700">Compte du syndic indisponible.</p>}
        {syndicId && user && (
          <>
            <p className="font-semibold text-gray-800">
              {profile?.full_name || user.email}
              {isAdminAccount && <span className="ml-1.5 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] text-blue-700">Admin</span>}
            </p>
            <p className="break-all text-gray-500">{user.email}</p>
            <Line label="Dernière visite" value={lastVisit ? formatAdminDateTime(lastVisit) : 'Jamais'} />
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link href={appendAdminFrom(`/admin/utilisateurs/${syndicId}`, `/admin/coproprietes/${coproId}`)} className="font-medium text-indigo-600 hover:underline">
                Ouvrir la fiche
              </Link>
              {!isAdminAccount && user.email && <AdminImpersonate email={user.email} />}
            </div>
          </>
        )}
      </Card>

      <Card icon={CreditCard} title="Facturation">
        {!billing && <p role="alert" className="text-red-700">Données de facturation indisponibles.</p>}
        {billing && !stripeCustomerId && <p className="text-gray-500">Aucun client Stripe.</p>}
        {billing && stripeCustomerId && (
          <>
            <Line label="MRR" value={formatAdminCurrency(billing.mrr)} />
            <Line label="Encaissé (24 mois)" value={formatAdminCurrency(billing.paidTotal)} />
            <Line label="Dernier paiement" value={billing.lastPaidAt ? formatAdminDate(new Date(billing.lastPaidAt * 1000).toISOString()) : 'Aucun'} />
            {billing.unpaid.map((invoice) => (
              <p key={invoice.id} className="font-semibold text-red-700">
                Facture à régler : {formatAdminCurrency(invoice.amountDue)}
                {invoice.url && <a href={invoice.url} target="_blank" rel="noopener noreferrer" className="ml-1.5 underline">voir</a>}
              </p>
            ))}
          </>
        )}
        {(stripeCustomerId || hasSubscription) && <AdminStripeSyncButton coproId={coproId} coproNom={coproNom} />}
      </Card>

      <Card icon={FolderOpen} title="Contenu">
        <Line
          label="Lots importés"
          value={lots.error ? '—' : `${lots.count ?? 0}${declaredLots ? ` sur ${declaredLots} déclarés` : ''}`}
        />
        <Line label="Dépenses" value={depenses.error ? '—' : `${depenses.data.length} · ${formatAdminCurrency(depensesTotal)}`} />
        <Line label="Incidents ouverts" value={incidents.error ? '—' : incidents.count ?? 0} />
        {openIncidents.length > 0 && (
          <ul className="divide-y divide-gray-100 border-t border-gray-100">
            {openIncidents.map((incident) => (
              <li key={incident.id} className="py-1.5">
                <p className="truncate font-medium text-gray-800">{incident.titre}</p>
                <p className="text-gray-500">
                  {LABELS_STATUT_INCIDENT[incident.statut] ?? incident.statut}
                  {incident.priorite ? ` · ${LABELS_PRIORITE[incident.priorite] ?? incident.priorite}` : ''}
                  {incident.date_declaration ? ` · ${formatAdminDate(incident.date_declaration)}` : ''}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
