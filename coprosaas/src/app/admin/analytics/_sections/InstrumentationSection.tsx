import { Activity, BarChart3, Eye, Users } from 'lucide-react';
import type { Ga4AdminAnalytics } from '@/lib/ga4-admin';
import type { AdminAnalyticsMetrics } from '../metrics';
import { BreakdownBar, DiagTable, fmtNumber, StatCard } from '../ui';

export default function InstrumentationSection({ m, analytics }: { m: AdminAnalyticsMetrics; analytics: Ga4AdminAnalytics }) {
  const diagSignalCount = m.gaMetrics.length + m.internalMetrics.length + m.stripeMetrics.length;

  return (
    <>
      {/* ── Audience web GA4 ────────────────────────────────── */}
      <section>
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-2xl border border-gray-200 bg-white p-3 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50">
            <Eye size={15} className="text-gray-400 group-open:text-indigo-500" />
            Audience web — GA4
            <span className="ml-1 text-[10px] text-gray-400">pages publiques · Consent Mode v2 · latence 24h</span>
            <span className="ml-auto text-xs text-gray-400">cliquer pour ouvrir</span>
          </summary>
          <div className="mt-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label="Visiteurs uniques (7j)"
                value={fmtNumber(m.gaWebUsers7d)}
                hint={`${fmtNumber(m.gaWebUsers30d)} sur 30j`}
                icon={Users}
                tone="bg-slate-100 text-slate-600"
              />
              <StatCard
                label="Sessions web (7j)"
                value={fmtNumber(m.gaWebSessions7d)}
                hint="sessions GA4 (publiques)"
                icon={Activity}
                tone="bg-slate-100 text-slate-600"
              />
              <StatCard
                label="Pages vues (7j)"
                value={fmtNumber(m.gaWebPageViews7d)}
                hint="pages_view GA4 publiques"
                icon={Eye}
                tone="bg-slate-100 text-slate-600"
              />
              <StatCard
                label="Pages dashboard (7j)"
                value={fmtNumber(m.dashboardPageViews7d)}
                hint={`${fmtNumber(m.dashboardPageViews30d)} sur 30j · dashboard_page_view`}
                icon={BarChart3}
                tone="bg-slate-100 text-slate-600"
              />
            </div>

            {(analytics.topPages.length > 0 || analytics.internalPlatformPages.length > 0) && (
              <div className="mt-4 grid gap-4 xl:grid-cols-2">
                {analytics.topPages.length > 0 && (
                  <div>
                    <h3 className="mb-2 text-xs font-semibold text-gray-700">Top pages web (30j)</h3>
                    <div className="space-y-2">
                      {analytics.topPages.slice(0, 6).map((page) => (
                        <div key={`${page.path}-${page.title}`} className="flex items-center justify-between rounded-xl border border-gray-100 px-3 py-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-gray-900">{page.title || page.path}</p>
                            <p className="truncate text-[10px] text-gray-400">{page.path}</p>
                          </div>
                          <div className="ml-3 shrink-0 text-right">
                            <p className="text-sm font-semibold text-gray-900">{fmtNumber(page.views)}</p>
                            <p className="text-[10px] text-gray-400">{fmtNumber(page.users)} util.</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {analytics.internalPlatformPages.length > 0 && (
                  <div>
                    <h3 className="mb-2 text-xs font-semibold text-gray-700">Top pages dashboard (30j)</h3>
                    <div className="space-y-2">
                      {analytics.internalPlatformPages.slice(0, 6).map((page) => (
                        <div key={`${page.area}-${page.path}`} className="flex items-center justify-between rounded-xl border border-gray-100 px-3 py-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-gray-900">{page.path}</p>
                            <p className="text-[10px] text-gray-400">{page.area}</p>
                          </div>
                          <p className="ml-3 shrink-0 text-sm font-semibold text-gray-900">{fmtNumber(page.views)}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {analytics.deviceCategories.length > 0 && (
                  <div>
                    <h3 className="mb-2 text-xs font-semibold text-gray-700">Appareils</h3>
                    <BreakdownBar items={analytics.deviceCategories} />
                  </div>
                )}

                {analytics.consentStates.length > 0 && (
                  <div>
                    <h3 className="mb-2 text-xs font-semibold text-gray-700">État consentement</h3>
                    <BreakdownBar items={analytics.consentStates} />
                  </div>
                )}
              </div>
            )}
          </div>
        </details>
      </section>

      {/* ── Diagnostics bruts ───────────────────────────────── */}
      <section>
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-2xl border border-gray-200 bg-white p-3 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50">
            <BarChart3 size={15} className="text-gray-400 group-open:text-indigo-500" />
            Diagnostics bruts (logs internes · GA4 · Stripe)
            <span className="ml-1 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-500">{diagSignalCount} signaux</span>
            <span className="ml-auto text-xs text-gray-400">cliquer pour ouvrir</span>
          </summary>
          <div className="mt-3 grid gap-4 xl:grid-cols-3">
            <DiagTable title="GA4 events bruts" items={m.gaMetrics} />
            <DiagTable title="Logs internes bruts" items={m.internalMetrics} />
            <DiagTable title="Stripe brut" items={m.stripeMetrics} />
          </div>
          {analytics.topEvents.length > 0 && (
            <section className="mt-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
              <h3 className="mb-3 text-sm font-semibold text-gray-900">Top événements GA4 custom (30j)</h3>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {analytics.topEvents.map((event) => (
                  <div key={event.name} className="flex items-center justify-between rounded-xl border border-gray-100 px-3 py-2">
                    <p className="text-xs font-medium text-gray-700">{event.name}</p>
                    <p className="text-sm font-semibold text-gray-900">{fmtNumber(event.count)}</p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </details>
      </section>
    </>
  );
}
