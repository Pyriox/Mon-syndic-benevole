// Page réservée aux admins (cookies) : rendue à chaque requête, sans cache de page partagé.
export const dynamic = 'force-dynamic';

import { requireAdminPage } from '@/lib/admin-page';
import { getCachedGa4AdminAnalytics } from '@/lib/ga4-admin-cache';
import AcquisitionSection from './_sections/AcquisitionSection';
import UsageSection from './_sections/UsageSection';
import PageHeader from './_sections/PageHeader';
import PeriodSelector from './_sections/PeriodSelector';
import WebAudienceSection from './_sections/WebAudienceSection';
import PlatformSection from './_sections/PlatformSection';
import { loadPeriodReport, loadPlatformTotals, loadSharedSets, loadUsageReport } from './load';
import { parsePeriod } from './period';

function Divider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 py-1">
      <div className="h-px flex-1 bg-gray-200" />
      <span className="text-[11px] font-semibold uppercase tracking-widest text-gray-400">{label}</span>
      <div className="h-px flex-1 bg-gray-200" />
    </div>
  );
}

export default async function AdminAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>;
}) {
  const { admin } = await requireAdminPage();

  const days = parsePeriod((await searchParams).period);
  const nowMs = new Date().getTime();
  const shared = loadSharedSets(admin);

  const [{ billing }, analytics, period, activity, platformTotals] = await Promise.all([
    shared,
    getCachedGa4AdminAnalytics(),
    loadPeriodReport(admin, days, nowMs, shared),
    loadUsageReport(admin, days, nowMs, shared),
    loadPlatformTotals(admin, shared),
  ]);
  const hasQueryError = period.hasError || activity.hasError;
  // GA4 ne fournit que les fenêtres 7 et 30 jours.
  const webWindow = days === 7 ? analytics.last7d : days === 30 ? analytics.last30d : null;
  const webVisitors = analytics.configured && !analytics.error ? webWindow?.activeUsers ?? null : null;

  return (
    <div className="space-y-6 pb-16">
      <PageHeader analytics={analytics} />

      {(!analytics.configured || analytics.error || !billing || hasQueryError) && (
        <div className="space-y-2">
          {!billing && (
            <section role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-red-900">Données Stripe indisponibles</h2>
              <p className="mt-1 text-xs text-red-800">Les indicateurs d’essais et de paiements affichent « — ».</p>
            </section>
          )}
          {!analytics.configured && (
            <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-amber-900">Configuration GA4 requise</h2>
              <p className="mt-1 text-xs text-amber-800">Variables manquantes : {analytics.missingVars.join(', ')}</p>
            </section>
          )}
          {analytics.error && (
            <section role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-red-900">GA4 indisponible</h2>
              <p className="mt-1 text-xs text-red-800">{analytics.error}</p>
            </section>
          )}
          {hasQueryError && (
            <section className="rounded-2xl border border-red-200 bg-red-50 p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-red-900">Erreur de chargement partielle</h2>
              <p className="mt-1 text-xs text-red-800">
                Une ou plusieurs requêtes ont échoué. Certaines métriques peuvent afficher 0. Actualiser la page pour réessayer.
              </p>
            </section>
          )}
        </div>
      )}

      <PeriodSelector days={days} />
      <AcquisitionSection report={period.report} webVisitors={webVisitors} />

      <Divider label="Usage" />
      <UsageSection days={days} usage={activity.usage} events={activity.events} />
      <PlatformSection totals={platformTotals} />

      <Divider label="Audience web" />
      <WebAudienceSection analytics={analytics} />
    </div>
  );
}
