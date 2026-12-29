import Link from 'next/link';
import { Activity, BarChart2, Clock, RefreshCcw, Users } from 'lucide-react';
import type { FeedEvent } from '../load';
import { periodVariation, type PeriodDays } from '../period';
import type { UsageReport } from '../usage';
import { fmtDuration, fmtNumber, maskEmail, relativeTime, SectionHeader, StatCard } from '../ui';

const FEED_META: Record<string, { icon: string; label: string; color: string }> = {
  subscription_created:   { icon: '✓', label: 'Abonnement activé', color: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
  trial_started:          { icon: '↗', label: 'Essai démarré',     color: 'text-amber-700 bg-amber-50 border-amber-200' },
  trial_cancelled:        { icon: '↓', label: 'Essai abandonné',   color: 'text-rose-700 bg-rose-50 border-rose-200' },
  payment_failed:         { icon: '✗', label: 'Paiement échoué',   color: 'text-red-700 bg-red-50 border-red-200' },
  subscription_cancelled: { icon: '↓', label: 'Résiliation',       color: 'text-orange-700 bg-orange-50 border-orange-200' },
};

function FeedRow({ event }: { event: FeedEvent }) {
  const meta = FEED_META[event.event_type];
  const email = maskEmail(event.user_email);
  return (
    <div className="flex items-start gap-3 border-b border-gray-50 py-2.5 last:border-0">
      <span className={`shrink-0 inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium ${meta?.color ?? 'border-gray-200 bg-gray-50 text-gray-600'}`}>
        {meta?.icon ?? '·'} {meta?.label ?? event.event_type}
      </span>
      <div className="min-w-0 flex-1">
        {/* Un compte effacé n'a plus d'identifiant : pas de fiche à ouvrir. */}
        {event.user_id
          ? <Link href={`/admin/utilisateurs/${event.user_id}`} className="block truncate text-xs text-indigo-600 hover:underline">{email}</Link>
          : <p className="truncate text-xs text-gray-700">{email}</p>}
        {event.label && <p className="truncate text-[10px] text-gray-400">{event.label}</p>}
      </div>
      <p className="ml-2 shrink-0 tabular-nums text-[11px] text-gray-400">{relativeTime(event.created_at)}</p>
    </div>
  );
}

export default function EngagementSection({ days, usage, events }: { days: PeriodDays; usage: UsageReport | null; events: FeedEvent[] }) {
  const trend = ({ current, previous }: { current: number; previous: number }) =>
    ({ current, prev: previous, pct: periodVariation(current, previous) });

  return (
    <>
      <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
        <SectionHeader icon={Activity} title={`Activité des comptes — ${days} jours`} subtitle={`Comparé aux ${days} jours précédents · hors admins et sessions de support`} />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="Utilisateurs actifs"
            value={usage ? fmtNumber(usage.activeUsers.current) : '—'}
            icon={Users}
            tone="bg-blue-50 text-blue-600"
            trend={usage ? trend(usage.activeUsers) : undefined}
          />
          <StatCard
            label="Actifs 24h"
            value={usage ? fmtNumber(usage.active24h) : '—'}
            icon={Users}
            tone="bg-blue-50 text-blue-600"
          />
          <StatCard
            label="Sessions"
            value={usage ? fmtNumber(usage.sessions.current) : '—'}
            icon={RefreshCcw}
            tone="bg-teal-50 text-teal-600"
            trend={usage ? trend(usage.sessions) : undefined}
          />
          <StatCard
            label="Durée moy. session"
            value={fmtDuration(usage?.avgSessionMinutes ?? null)}
            hint="Sessions terminées · à 5 min près"
            icon={Clock}
            tone="bg-teal-50 text-teal-600"
          />
        </div>
      </section>

      <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
        <SectionHeader icon={BarChart2} title="Événements clés récents" subtitle="Essais, abonnements, paiements échoués et résiliations" />
        {events.length === 0
          ? <p className="py-8 text-center text-sm text-gray-400">Aucun événement récent.</p>
          : events.map((event, i) => <FeedRow key={`feed-${i}`} event={event} />)}
      </section>
    </>
  );
}
