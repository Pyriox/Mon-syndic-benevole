import type { ReactNode } from 'react';
import Link from 'next/link';
import { Bell, Clock, CreditCard, LifeBuoy, Mail, Send, XCircle, Zap } from 'lucide-react';
import { formatAdminCurrency, formatAdminDate } from '@/lib/admin-format';
import type { TrialEnding } from '@/lib/admin-alerts';
import AdminInvitationDelete from '../AdminInvitationDelete';
import AdminUserConfirmActions from '../AdminUserConfirmActions';

export type UnpaidInvoice = {
  id: string;
  amountDue: number;
  created: number;
  url: string | null;
  coproId: string | null;
  coproName: string | null;
};

export type DashboardAlertsData = {
  support: number;
  unpaidSubscriptions: number;
  unpaidInvoices: UnpaidInvoice[];
  trials: TrialEnding[];
  emailIncidents: number;
  renewals: { count: number; names: string[] };
  unconfirmed: { count: number; rows: Array<{ id: string; email: string | null }> };
  invitations: { count: number; rows: Array<{ id: string; email: string }> };
};

export const UNPAID_HREF = '/admin/coproprietes?plan=passe_du';
export const RENEWALS_HREF = '/admin/coproprietes?plan=actif&sort=renewal&order=asc';
export const TRIALS_HREF = '/admin/coproprietes?plan=essai&sort=renewal&order=asc';
export const UNCONFIRMED_HREF = '/admin/utilisateurs?verified=no&sort=created&order=asc';

const LIST_SIZE = 5;

export function countDashboardAlerts(data: DashboardAlertsData): number {
  return data.support + data.unpaidSubscriptions + data.unpaidInvoices.length + data.trials.length
    + data.emailIncidents + data.renewals.count + data.unconfirmed.count + data.invitations.count;
}

const TONES = {
  red: { box: 'bg-red-50 border-red-200', title: 'text-red-800', text: 'text-red-700', icon: 'text-red-600' },
  amber: { box: 'bg-amber-50 border-amber-200', title: 'text-amber-800', text: 'text-amber-700', icon: 'text-amber-600' },
  orange: { box: 'bg-orange-50 border-orange-200', title: 'text-orange-800', text: 'text-orange-700', icon: 'text-orange-600' },
  indigo: { box: 'bg-indigo-50 border-indigo-200', title: 'text-indigo-800', text: 'text-indigo-700', icon: 'text-indigo-600' },
};

function plural(count: number) {
  return count > 1 ? 's' : '';
}

function AlertBox({
  tone, icon: Icon, title, href, linkLabel, children,
}: {
  tone: keyof typeof TONES;
  icon: typeof Bell;
  title: string;
  href?: string;
  linkLabel?: string;
  children?: ReactNode;
}) {
  const styles = TONES[tone];
  return (
    <div className={`rounded-xl border p-3 ${styles.box}`}>
      <div className="flex items-start gap-3">
        <Icon size={14} className={`mt-0.5 shrink-0 ${styles.icon}`} />
        <p className={`text-sm font-semibold ${styles.title}`}>{title}</p>
      </div>
      <div className={`pl-6 text-xs ${styles.text}`}>
        {children}
        {href && <Link href={href} className="mt-1 inline-block font-medium hover:underline">{linkLabel} →</Link>}
      </div>
    </div>
  );
}

export default function DashboardAlerts({ data }: { data: DashboardAlertsData }) {
  const total = countDashboardAlerts(data);
  if (total === 0) return null;
  const { support, unpaidSubscriptions, unpaidInvoices, trials, emailIncidents, renewals, unconfirmed, invitations } = data;

  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide flex items-center gap-1.5">
        <Bell size={12} className="text-amber-700" />
        {total} alerte{plural(total)}
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        {support > 0 && (
          <AlertBox tone="indigo" icon={LifeBuoy} title={`${support} ticket${plural(support)} support à traiter`} href="/admin/support" linkLabel="Voir les tickets">
            <p className="mt-0.5">Dernier message client ou ticket encore sans réponse.</p>
          </AlertBox>
        )}
        {unpaidSubscriptions > 0 && (
          <AlertBox tone="red" icon={CreditCard} title={`${unpaidSubscriptions} abonnement${plural(unpaidSubscriptions)} impayé${plural(unpaidSubscriptions)}`} href={UNPAID_HREF} linkLabel="Voir les copropriétés" />
        )}
        {unpaidInvoices.length > 0 && (
          <AlertBox tone="red" icon={XCircle} title={`${unpaidInvoices.length} facture${plural(unpaidInvoices.length)} à relancer · ${formatAdminCurrency(unpaidInvoices.reduce((sum, invoice) => sum + invoice.amountDue, 0))}`}>
            <ul className="mt-2 space-y-1">
              {unpaidInvoices.slice(0, LIST_SIZE).map((invoice) => (
                <li key={invoice.id} className="flex flex-wrap items-center gap-x-2">
                  {invoice.coproId
                    ? <Link href={`/admin/coproprietes/${invoice.coproId}`} className="font-medium hover:underline">{invoice.coproName}</Link>
                    : <span>Client Stripe non rattaché</span>}
                  <span>{formatAdminCurrency(invoice.amountDue)} · {formatAdminDate(new Date(invoice.created * 1000).toISOString())}</span>
                  {invoice.url && <a href={invoice.url} target="_blank" rel="noopener noreferrer" className="underline">Facture</a>}
                </li>
              ))}
            </ul>
            {unpaidInvoices.length > LIST_SIZE && (
              <a href="https://dashboard.stripe.com/invoices?status=open" target="_blank" rel="noopener noreferrer" className="mt-1 inline-block font-medium hover:underline">
                + {unpaidInvoices.length - LIST_SIZE} dans Stripe →
              </a>
            )}
          </AlertBox>
        )}
        {trials.length > 0 && (
          <AlertBox tone="amber" icon={Zap} title={`${trials.length} essai${plural(trials.length)} se termine${trials.length > 1 ? 'nt' : ''} sous 7 jours`} href={TRIALS_HREF} linkLabel="Voir les essais">
            <ul className="mt-2 space-y-1">
              {trials.slice(0, LIST_SIZE).map((trial) => (
                <li key={trial.id}>
                  <Link href={`/admin/coproprietes/${trial.id}`} className="font-medium hover:underline">{trial.nom}</Link>
                  {' · '}{formatAdminDate(trial.plan_period_end)}
                </li>
              ))}
            </ul>
          </AlertBox>
        )}
        {emailIncidents > 0 && (
          <AlertBox tone="orange" icon={Mail} title={`${emailIncidents} incident${plural(emailIncidents)} e-mail sur 7 jours`} href="/admin/emails?status=trouble" linkLabel="Voir les incidents">
            <p className="mt-0.5">Échecs, rebonds et plaintes.</p>
          </AlertBox>
        )}
        {renewals.count > 0 && (
          <AlertBox tone="amber" icon={Clock} title={`${renewals.count} renouvellement${plural(renewals.count)} dans moins de 14 jours`} href={RENEWALS_HREF} linkLabel="Voir les échéances">
            <p className="mt-0.5 truncate">{renewals.names.join(', ')}</p>
          </AlertBox>
        )}
        {unconfirmed.count > 0 && (
          <AlertBox tone="amber" icon={Clock} title={`${unconfirmed.count} compte${plural(unconfirmed.count)} non vérifié${plural(unconfirmed.count)} depuis plus de 7j`} href={UNCONFIRMED_HREF} linkLabel="Voir la liste complète">
            <ul className="mt-2 space-y-2">
              {unconfirmed.rows.map((account) => (
                <li key={account.id} className="flex flex-col gap-1.5">
                  <span className="truncate">{account.email}</span>
                  <div className="flex gap-2 flex-wrap">
                    <AdminUserConfirmActions userId={account.id} userEmail={account.email ?? ''} />
                  </div>
                </li>
              ))}
            </ul>
          </AlertBox>
        )}
        {invitations.count > 0 && (
          <AlertBox tone="orange" icon={Send} title={`${invitations.count} invitation${plural(invitations.count)} expirée${plural(invitations.count)} — à supprimer`}>
            <ul className="mt-2 space-y-1">
              {invitations.rows.map((invitation) => (
                <li key={invitation.id} className="flex items-center justify-between gap-2">
                  <span className="truncate">{invitation.email}</span>
                  <AdminInvitationDelete invitationId={invitation.id} email={invitation.email} />
                </li>
              ))}
            </ul>
          </AlertBox>
        )}
      </div>
    </div>
  );
}
