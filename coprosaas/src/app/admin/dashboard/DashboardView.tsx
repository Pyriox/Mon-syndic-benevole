import type { ReactNode } from 'react';
import Link from 'next/link';
import {
  ArrowRightLeft, Banknote, CreditCard, LifeBuoy, Mail, Receipt, Send, TrendingDown, TrendingUp, UserPlus, Users, Clock, XCircle, Zap,
} from 'lucide-react';
import type { DashboardData, FunnelPeriod } from '@/lib/admin-dashboard-data';
import type { CoproDeadline } from '@/lib/admin-dashboard';
import { formatRelativeDayLabel } from '@/lib/admin-date';
import { formatAdminCurrency, formatAdminDate } from '@/lib/admin-format';
import { formatStripeFetchedAt } from '@/lib/admin-stripe-cache';
import AdminStatCard from '../AdminStatCard';
import AdminInvitationDelete from '../AdminInvitationDelete';
import AdminUserConfirmActions from '../AdminUserConfirmActions';

const LIST_SIZE = 5;
const NONE = '—';

const EXTERNAL_LINKS = [
  ['Stripe', 'https://dashboard.stripe.com/subscriptions'],
  ['Supabase', 'https://supabase.com/dashboard/project/ybhqvpnafwertoricfce'],
  ['Vercel', 'https://vercel.com/dashboard'],
  ['Resend', 'https://resend.com/emails'],
  ['GA4', 'https://analytics.google.com'],
  ['Search Console', 'https://search.google.com/search-console'],
];

const PERIODS: Array<[FunnelPeriod, string]> = [['30', '30 jours'], ['90', '90 jours'], ['tout', 'Tout']];

const TONES = { red: 'text-red-600', amber: 'text-amber-600', orange: 'text-orange-600', indigo: 'text-indigo-600' };

const monthLabel = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit', timeZone: 'UTC' });

function plural(count: number) {
  return count > 1 ? 's' : '';
}

function orDash<T>(value: T | null, format: (value: T) => string | number): string | number {
  return value === null ? NONE : format(value);
}

function cashTrend({ total12, previous12 }: { total12: number; previous12: number }) {
  if (previous12 <= 0) return 'Aucun encaissement sur la période précédente';
  const delta = Math.round(((total12 - previous12) / previous12) * 100);
  return `${delta >= 0 ? '+' : ''}${delta} % vs 12 mois précédents`;
}

function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="bg-white rounded-xl border border-gray-200 shadow-sm">
      <div className="flex items-center justify-between gap-3 flex-wrap px-5 py-3 border-b border-gray-100">
        <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="px-5 py-8 text-center text-sm text-gray-500">{children}</p>;
}

function DeadlineList({ rows }: { rows: CoproDeadline[] }) {
  return (
    <ul className="mt-1 space-y-0.5 text-sm text-gray-600">
      {rows.slice(0, LIST_SIZE).map((row) => (
        <li key={row.id}>
          <Link href={`/admin/coproprietes/${row.id}`} className="font-medium text-gray-800 hover:underline">{row.nom}</Link>
          {' · '}{formatAdminDate(row.date)}
        </li>
      ))}
      {rows.length > LIST_SIZE && <li>+ {rows.length - LIST_SIZE} autre{plural(rows.length - LIST_SIZE)}</li>}
    </ul>
  );
}

type TodoItem = {
  key: string;
  icon: typeof Clock;
  tone: keyof typeof TONES;
  title: string;
  href?: string;
  linkLabel?: string;
  children?: ReactNode;
};

function buildTodo(todo: DashboardData['todo']): TodoItem[] {
  const items: TodoItem[] = [];
  const { support, unpaidInvoices, unpaidCopros, trials, emailIncidents, renewals, unconfirmed, invitations } = todo;

  if (support) {
    items.push({
      key: 'support', icon: LifeBuoy, tone: 'indigo', href: '/admin/support', linkLabel: 'Répondre',
      title: `${support} ticket${plural(support)} support à traiter`,
    });
  }
  if (unpaidInvoices?.length) {
    items.push({
      key: 'invoices', icon: XCircle, tone: 'red',
      title: `${unpaidInvoices.length} facture${plural(unpaidInvoices.length)} impayée${plural(unpaidInvoices.length)} · ${formatAdminCurrency(unpaidInvoices.reduce((sum, invoice) => sum + invoice.amountDue, 0))}`,
      children: (
        <ul className="mt-1 space-y-0.5 text-sm text-gray-600">
          {unpaidInvoices.slice(0, LIST_SIZE).map((invoice) => (
            <li key={invoice.id} className="flex flex-wrap items-center gap-x-2">
              {invoice.coproId
                ? <Link href={`/admin/coproprietes/${invoice.coproId}`} className="font-medium text-gray-800 hover:underline">{invoice.coproName}</Link>
                : <span>Client Stripe non rattaché</span>}
              <span>{formatAdminCurrency(invoice.amountDue)} · {formatAdminDate(new Date(invoice.created * 1000).toISOString())}</span>
              {invoice.url && <a href={invoice.url} target="_blank" rel="noopener noreferrer" className="underline">Facture</a>}
            </li>
          ))}
          {unpaidInvoices.length > LIST_SIZE && (
            <li>
              <a href="https://dashboard.stripe.com/invoices?status=open" target="_blank" rel="noopener noreferrer" className="underline">
                + {unpaidInvoices.length - LIST_SIZE} dans Stripe
              </a>
            </li>
          )}
        </ul>
      ),
    });
  } else if (unpaidInvoices === null && unpaidCopros) {
    items.push({
      key: 'unpaid-copros', icon: XCircle, tone: 'red', href: '/admin/coproprietes?plan=passe_du', linkLabel: 'Voir',
      title: `${unpaidCopros} copropriété${plural(unpaidCopros)} en impayé (d’après la base)`,
    });
  }
  if (trials?.length) {
    items.push({
      key: 'trials', icon: Zap, tone: 'amber', href: '/admin/coproprietes?plan=essai&sort=renewal&order=asc', linkLabel: 'Voir',
      title: `${trials.length} essai${plural(trials.length)} se termine${trials.length > 1 ? 'nt' : ''} sous 7 jours`,
      children: <DeadlineList rows={trials} />,
    });
  }
  if (emailIncidents) {
    items.push({
      key: 'emails', icon: Mail, tone: 'orange', href: '/admin/emails?status=trouble', linkLabel: 'Voir',
      title: `${emailIncidents} e-mail${plural(emailIncidents)} en échec sur 7 jours`,
    });
  }
  if (renewals?.length) {
    items.push({
      key: 'renewals', icon: Clock, tone: 'amber', href: '/admin/coproprietes?plan=actif&sort=renewal&order=asc', linkLabel: 'Voir',
      title: `${renewals.length} renouvellement${plural(renewals.length)} sous 14 jours`,
      children: <DeadlineList rows={renewals} />,
    });
  }
  if (unconfirmed?.length) {
    items.push({
      key: 'unconfirmed', icon: Clock, tone: 'orange', href: '/admin/utilisateurs?verified=no&sort=created&order=asc', linkLabel: 'Tous',
      title: `${unconfirmed.length} compte${plural(unconfirmed.length)} non vérifié${plural(unconfirmed.length)} depuis plus de 7 jours`,
      children: (
        <ul className="mt-2 space-y-2">
          {unconfirmed.slice(0, LIST_SIZE).map((account) => (
            <li key={account.id} className="flex flex-col gap-1.5">
              <Link href={`/admin/utilisateurs/${account.id}`} className="truncate text-sm text-gray-800 hover:underline">{account.email}</Link>
              <div className="flex gap-2 flex-wrap">
                <AdminUserConfirmActions userId={account.id} userEmail={account.email ?? ''} />
              </div>
            </li>
          ))}
        </ul>
      ),
    });
  }
  if (invitations?.count) {
    items.push({
      key: 'invitations', icon: Send, tone: 'orange',
      title: `${invitations.count} invitation${plural(invitations.count)} expirée${plural(invitations.count)} à supprimer`,
      children: (
        <ul className="mt-1 space-y-0.5">
          {invitations.rows.map((invitation) => (
            <li key={invitation.id} className="flex items-center justify-between gap-2">
              <span className="truncate text-sm text-gray-600">{invitation.email}</span>
              <AdminInvitationDelete invitationId={invitation.id} email={invitation.email} />
            </li>
          ))}
        </ul>
      ),
    });
  }
  return items;
}

function WatchRow({ label, value, href, detail }: { label: string; value: string | number; href?: string; detail?: ReactNode }) {
  return (
    <li className="px-5 py-3">
      <div className="flex items-baseline justify-between gap-3">
        {href
          ? <Link href={href} className="text-sm text-gray-700 hover:underline">{label} →</Link>
          : <span className="text-sm text-gray-700">{label}</span>}
        <span className="text-base font-bold text-gray-900 tabular-nums">{value}</span>
      </div>
      {detail}
    </li>
  );
}

function Watch({ watch }: { watch: DashboardData['watch'] }) {
  const { inactive30d, cancellations, orphans, pendingDeletions, newSubscriptions30d, cancelled30d } = watch;
  return (
    <Panel title="À surveiller">
      <ul className="divide-y divide-gray-100">
        <WatchRow label="Premiers paiements (30 j)" value={orDash(newSubscriptions30d, String)} />
        <WatchRow label="Résiliations effectives (30 j)" value={orDash(cancelled30d, String)} />
        <WatchRow
          label="Résiliations programmées"
          value={orDash(cancellations, (rows) => rows.length)}
          detail={cancellations?.length ? <DeadlineList rows={cancellations} /> : null}
        />
        <WatchRow label="Comptes inactifs depuis 30 jours" value={orDash(inactive30d, String)} href="/admin/utilisateurs?sort=last_active&order=asc" />
        <WatchRow
          label="Copropriétés sans syndic"
          value={orDash(orphans, (summary) => summary.count)}
          href="/admin/coproprietes?orphaned=1"
          detail={orphans?.count ? (
            <p className="mt-0.5 text-sm text-gray-500">
              {orphans.nextDeletion ? `Prochaine suppression le ${formatAdminDate(orphans.nextDeletion)}` : 'Aucune suppression programmée'}
              {orphans.awaitingNotice > 0 && ` · ${orphans.awaitingNotice} en attente d’avertissement`}
            </p>
          ) : null}
        />
        <WatchRow
          label="Comptes en attente de suppression"
          value={orDash(pendingDeletions, (rows) => rows.length)}
          detail={pendingDeletions?.length ? (
            <ul className="mt-1 space-y-0.5 text-sm text-gray-600">
              {pendingDeletions.slice(0, LIST_SIZE).map((account) => (
                <li key={account.id}>
                  <Link href={`/admin/utilisateurs/${account.id}`} className="font-medium text-gray-800 hover:underline">{account.email}</Link>
                  {' · le '}{formatAdminDate(account.scheduledFor)}
                </li>
              ))}
            </ul>
          ) : null}
        />
      </ul>
    </Panel>
  );
}

function Funnel({ steps, period }: { steps: DashboardData['funnel']; period: FunnelPeriod }) {
  const total = steps?.[0]?.count ?? 0;
  return (
    <Panel
      title="Activation des comptes"
      action={(
        <nav className="flex gap-1" aria-label="Période d’inscription">
          {PERIODS.map(([value, label]) => (
            <Link
              key={value}
              href={`/admin/dashboard?periode=${value}`}
              scroll={false}
              aria-current={value === period ? 'page' : undefined}
              className={`rounded-md px-2 py-1 text-xs font-medium ${value === period ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`}
            >
              {label}
            </Link>
          ))}
        </nav>
      )}
    >
      {!steps ? <Empty>Données indisponibles</Empty> : total === 0 ? <Empty>Aucun compte créé sur la période</Empty> : (
        <ol className="px-5 py-4 space-y-3">
          {steps.map((step) => {
            const pct = Math.round((step.count / total) * 100);
            return (
              <li key={step.label}>
                <div className="flex justify-between gap-3 text-sm">
                  <span className="text-gray-700">{step.label}</span>
                  <span className="font-semibold text-gray-900 tabular-nums">{step.count} <span className="font-normal text-gray-500">({pct} %)</span></span>
                </div>
                <div className="mt-1 h-2 rounded-full bg-gray-100 overflow-hidden">
                  <div className="h-full rounded-full bg-indigo-500" style={{ width: `${pct}%` }} />
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

function CashChart({ chart }: { chart: DashboardData['chart'] }) {
  const max = Math.max(...(chart?.months.map((month) => month.cash) ?? []), 1);
  return (
    <Panel title="Encaissements sur 12 mois">
      {!chart ? <Empty>Données Stripe indisponibles</Empty> : (
        <div className="px-5 py-4">
          {/* Sens inversé : sur petit écran, le défilement s'ouvre sur les mois récents. */}
          <div className="flex flex-row-reverse overflow-x-auto">
            <ol className="flex flex-1 gap-2 min-w-[760px]">
              {chart.months.map((month, index) => (
                <li key={month.key} className="flex-1 text-center whitespace-nowrap">
                  <div className="h-36 flex flex-col justify-end">
                    {month.cash > 0 && (
                      <>
                        <span className="text-xs font-semibold text-gray-700 tabular-nums">{formatAdminCurrency(month.cash)}</span>
                        <span className="text-[11px] text-gray-500">{month.count} paiement{plural(month.count)}</span>
                      </>
                    )}
                    <div
                      className={`mt-1 w-full rounded-t-md ${index === chart.months.length - 1 ? 'bg-emerald-500' : 'bg-indigo-300'}`}
                      style={{ height: `${month.cash > 0 ? Math.max((month.cash / max) * 60, 3) : 1}%` }}
                    />
                  </div>
                  <p className="mt-1.5 text-xs text-gray-500">{monthLabel.format(new Date(`${month.key}-01T00:00:00Z`))}</p>
                </li>
              ))}
            </ol>
          </div>
          <p className="mt-3 pt-3 border-t border-gray-100 text-sm text-gray-600">
            Dont {formatAdminCurrency(chart.renewalCash)} de renouvellements ({chart.renewalCount}).
          </p>
        </div>
      )}
    </Panel>
  );
}

export default function DashboardView({ data, period, now }: { data: DashboardData; period: FunnelPeriod; now: Date }) {
  const { kpis, todo, recentSignups } = data;
  const todoItems = buildTodo(todo);

  return (
    <div className="space-y-6 pb-16">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Tableau de bord</h1>
        <p className="text-sm text-gray-500">
          {now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' })}
        </p>
      </div>

      {data.unavailable.length > 0 && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          Données indisponibles : {data.unavailable.join(', ')}. Les indicateurs concernés affichent « — » ; rechargez la page ou consultez les logs serveur.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <AdminStatCard
          label="Revenu mensuel récurrent"
          value={orDash(kpis.mrr, formatAdminCurrency)}
          sub={kpis.mrr === null ? undefined : `${formatAdminCurrency(kpis.mrr * 12)} par an · remises déduites`}
          icon={Banknote}
          color="bg-emerald-100 text-emerald-600"
        />
        <AdminStatCard
          label="Abonnés"
          value={orDash(kpis.subscribers, (s) => s.count)}
          sub={kpis.subscribers
            ? `Essentiel ${kpis.subscribers.breakdown.essentiel} · Confort ${kpis.subscribers.breakdown.confort} · Illimité ${kpis.subscribers.breakdown.illimite} · ${kpis.subscribers.trials} essai${plural(kpis.subscribers.trials)}${kpis.subscribers.addons ? ` · ${kpis.subscribers.addons} option${plural(kpis.subscribers.addons)}` : ''}`
            : undefined}
          icon={CreditCard}
          color="bg-blue-100 text-blue-600"
        />
        <AdminStatCard
          label="Encaissé (12 mois)"
          value={orDash(kpis.cash, (c) => formatAdminCurrency(c.total12))}
          sub={kpis.cash ? cashTrend(kpis.cash) : undefined}
          icon={Receipt}
          color="bg-violet-100 text-violet-600"
        />
        <AdminStatCard
          label="Inscrits (30 jours)"
          value={orDash(kpis.signups, (s) => s.last30)}
          sub={kpis.signups ? `${kpis.signups.previous30} les 30 jours précédents` : undefined}
          icon={Users}
          color="bg-indigo-100 text-indigo-600"
        />
        <AdminStatCard
          label="Taux d’abonnement"
          value={orDash(kpis.subscriptionRate, (r) => `${r.rate} %`)}
          sub={kpis.subscriptionRate ? `${kpis.subscriptionRate.subscribed} abonnées / ${kpis.subscriptionRate.copros} copropriétés avec syndic` : undefined}
          icon={TrendingUp}
          color="bg-teal-100 text-teal-600"
        />
        <AdminStatCard
          label="Conversion essai → payant"
          value={orDash(kpis.trialConversion, (t) => (t.finished > 0 ? `${t.rate} %` : NONE))}
          sub={kpis.trialConversion
            ? `${kpis.trialConversion.converted} / ${kpis.trialConversion.finished} essai${plural(kpis.trialConversion.finished)} terminé${plural(kpis.trialConversion.finished)} (${kpis.trialConversion.windowDays} j)${kpis.trialConversion.pending ? ` · ${kpis.trialConversion.pending} en attente de paiement` : ''} · ${kpis.trialConversion.ongoing} en cours`
            : undefined}
          icon={ArrowRightLeft}
          color="bg-amber-100 text-amber-600"
          className="lg:col-span-2"
        />
        <AdminStatCard
          label="Résiliation (30 jours)"
          value={orDash(kpis.churn, (c) => (c.atStart > 0 ? `${c.rate} %` : NONE))}
          sub={kpis.churn ? `${kpis.churn.churned} résilié${plural(kpis.churn.churned)} / ${kpis.churn.atStart} client${plural(kpis.churn.atStart)} payant${plural(kpis.churn.atStart)} il y a 30 j` : undefined}
          icon={TrendingDown}
          color="bg-gray-100 text-gray-500"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2 items-start">
        <Panel title="À faire">
          {todoItems.length === 0 ? (
            <Empty>{data.unavailable.length ? 'Rien à traiter parmi les données disponibles.' : 'Rien à traiter pour le moment.'}</Empty>
          ) : (
            <ul className="divide-y divide-gray-100">
              {todoItems.map(({ key, icon: Icon, tone, title, href, linkLabel, children }) => (
                <li key={key} className="flex gap-3 px-5 py-3">
                  <Icon size={16} className={`mt-0.5 shrink-0 ${TONES[tone]}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-sm font-semibold text-gray-900">{title}</p>
                      {href && <Link href={href} className="shrink-0 text-sm font-medium text-indigo-600 hover:underline">{linkLabel} →</Link>}
                    </div>
                    {children}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Watch watch={data.watch} />
      </div>

      <CashChart chart={data.chart} />

      <div className="grid gap-6 lg:grid-cols-2 items-start">
        <Funnel steps={data.funnel} period={period} />
        <Panel title="Inscriptions récentes (7 jours)">
          {!recentSignups ? <Empty>Liste indisponible</Empty> : recentSignups.length === 0 ? <Empty>Aucune inscription cette semaine</Empty> : (
            <ul className="divide-y divide-gray-100">
              {recentSignups.map((user) => (
                <li key={user.id}>
                  <Link href={`/admin/utilisateurs/${user.id}`} className="flex items-center gap-3 px-5 py-2.5 hover:bg-gray-50">
                    <UserPlus size={16} className="shrink-0 text-indigo-500" />
                    <span className="min-w-0 flex-1 truncate text-sm text-gray-800">{user.email}</span>
                    <span className="shrink-0 text-xs text-gray-500">{user.isMember ? 'Membre' : 'Syndic'} · {formatRelativeDayLabel(user.createdAt, now)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-500">
        <Link href="/admin/analytics" className="hover:underline">Analytics et chiffres de la plateforme</Link>
        {EXTERNAL_LINKS.map(([label, href]) => (
          <a key={href} href={href} target="_blank" rel="noopener noreferrer" className="hover:underline">{label} ↗</a>
        ))}
        {data.stripeFetchedAt && <span className="ml-auto">Données Stripe de {formatStripeFetchedAt(data.stripeFetchedAt)}</span>}
      </footer>
    </div>
  );
}
