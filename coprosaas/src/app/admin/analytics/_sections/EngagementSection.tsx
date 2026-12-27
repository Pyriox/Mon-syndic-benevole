import { Activity, BarChart2, Clock, RefreshCcw, UserPlus, Users } from 'lucide-react';
import { formatRelativeDayLabel } from '@/lib/admin-date';
import type { AdminAnalyticsMetrics, RecentFeedEvent } from '../metrics';
import { fmtDuration, fmtNumber, maskEmail, relativeTime, SectionHeader, StatCard } from '../ui';

const FEED_META: Record<string, { icon: string; label: string; color: string }> = {
  user_registered:        { icon: '🆕', label: 'Inscription',       color: 'text-violet-700 bg-violet-50 border-violet-200' },
  subscription_created:   { icon: '✓',  label: 'Abonnement activé', color: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
  trial_started:          { icon: '↗',  label: 'Essai démarré',     color: 'text-amber-700 bg-amber-50 border-amber-200' },
  payment_failed:         { icon: '✗',  label: 'Paiement échoué',   color: 'text-red-700 bg-red-50 border-red-200' },
  subscription_cancelled: { icon: '↓',  label: 'Résiliation',       color: 'text-orange-700 bg-orange-50 border-orange-200' },
};

function FeedEvent({ event }: { event: RecentFeedEvent }) {
  const meta = FEED_META[event.event_type];
  return (
    <div className="flex items-start gap-3 border-b border-gray-50 py-2.5 last:border-0">
      <span className={`shrink-0 inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium ${meta?.color ?? 'border-gray-200 bg-gray-50 text-gray-600'}`}>
        {meta?.icon ?? '·'} {meta?.label ?? event.event_type}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs text-gray-700">{maskEmail(event.user_email)}</p>
        {event.label && <p className="truncate text-[10px] text-gray-400">{event.label}</p>}
      </div>
      <p className="ml-2 shrink-0 tabular-nums text-[11px] text-gray-400">{relativeTime(event.created_at)}</p>
    </div>
  );
}

export default function EngagementSection({ m }: { m: AdminAnalyticsMetrics }) {
  const signupFeedEvents = m.recentFeedEvents.filter((e) => e.event_type === 'user_registered');
  const conversionFeedEvents = m.recentFeedEvents.filter((e) => e.event_type !== 'user_registered');

  return (
    <>
      <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
        <SectionHeader icon={Activity} title="Engagement utilisateurs" subtitle="Logs internes (last_active_at) · hors admins" />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="Actifs 24h"
            value={m.internalActive24h === 0 ? '—' : fmtNumber(m.internalActive24h)}
            hint={m.internalActive24h === 0 ? 'Aucune activité détectée' : 'utilisateurs ayant accédé à une page'}
            icon={Users}
            tone="bg-blue-50 text-blue-600"
          />
          <StatCard
            label="Actifs 7j"
            value={m.internalActive7d === 0 ? '—' : fmtNumber(m.internalActive7d)}
            hint={`${fmtNumber(m.internalActiveTotalCount)} sur 30j`}
            icon={Users}
            tone="bg-blue-50 text-blue-600"
            trend={m.trendActive}
          />
          <StatCard
            label="Sessions 7j"
            value={m.sessionsTotal7d === 0 ? '—' : fmtNumber(m.sessionsTotal7d)}
            hint={
              m.sessionsTotal7d === 0
                ? 'Données en cours de collecte'
                : m.sessionsCompletedPct !== null
                  ? `${m.sessionsCompletedPct}% terminées proprement`
                  : 'Sessions démarrées (user_sessions)'
            }
            icon={RefreshCcw}
            tone="bg-teal-50 text-teal-600"
          />
          <StatCard
            label="Durée moy. session"
            value={fmtDuration(m.avgSessionDurationMinutes)}
            hint={
              m.avgSessionDurationMinutes === null
                ? 'Toutes sessions encore ouvertes'
                : `Sur ${m.sessionsCompletedPct ?? '?'}% de sessions terminées`
            }
            icon={Clock}
            tone="bg-teal-50 text-teal-600"
          />
        </div>
      </section>

      {/* ── Inscriptions + Activité récente ─────────────────── */}
      <div className="grid gap-4 xl:grid-cols-2">
        <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <SectionHeader icon={UserPlus} title="Dernières inscriptions" subtitle="hors admins · user_registered" />
          {signupFeedEvents.length === 0 ? (
            <div className="flex flex-col items-center py-8 text-center">
              <UserPlus size={24} className="text-gray-200 mb-2" />
              <p className="text-sm text-gray-400">Aucune inscription récente.</p>
              <p className="text-xs text-gray-300 mt-1">Les nouvelles inscriptions apparaîtront ici.</p>
            </div>
          ) : (
            <div className="divide-y divide-gray-50">
              {signupFeedEvents.map((event, i) => (
                <div key={`signup-${i}`} className="flex items-center justify-between py-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-100 text-xs font-bold text-violet-600">
                      {(event.user_email ?? '?').slice(0, 1).toUpperCase()}
                    </div>
                    <p className="truncate text-sm text-gray-700">{event.user_email ?? '—'}</p>
                  </div>
                  <p className="ml-3 shrink-0 tabular-nums text-[11px] text-gray-400">{formatRelativeDayLabel(event.created_at)}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <SectionHeader
            icon={BarChart2}
            title="Événements clés récents"
            subtitle="subscription_created · trial_started · payment_failed · subscription_cancelled"
          />
          {conversionFeedEvents.length === 0 ? (
            <div className="flex flex-col items-center py-8 text-center">
              <BarChart2 size={24} className="text-gray-200 mb-2" />
              <p className="text-sm text-gray-400">Aucun événement de conversion récent.</p>
              <p className="text-xs text-gray-300 mt-1">Les essais, abonnements et alertes apparaîtront ici.</p>
            </div>
          ) : (
            <div>
              {conversionFeedEvents.map((event, i) => (
                <FeedEvent key={`feed-${i}`} event={event} />
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
