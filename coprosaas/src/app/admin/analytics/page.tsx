// Page réservée aux admins (cookies) : rendue à chaque requête, sans cache de page partagé.
export const dynamic = 'force-dynamic';

import { requireAdminPage } from '@/lib/admin-page';
import AcquisitionSection from './_sections/AcquisitionSection';
import AlertsSection from './_sections/AlertsSection';
import EngagementSection from './_sections/EngagementSection';
import HeaderSection from './_sections/HeaderSection';
import InstrumentationSection from './_sections/InstrumentationSection';
import PlatformSection from './_sections/PlatformSection';
import { loadAnalyticsMetrics, loadPeriodReport, loadPlatformTotals, loadSharedSets } from './load';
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

  const [{ analytics, metrics: m, billingAvailable, hasError }, period, platformTotals] = await Promise.all([
    loadAnalyticsMetrics(admin, nowMs, shared),
    loadPeriodReport(admin, days, nowMs, shared),
    loadPlatformTotals(admin, shared),
  ]);
  const hasQueryError = hasError || period.hasError;
  // GA4 ne fournit que les fenêtres 7 et 30 jours.
  const webVisitors = days === 7 ? m.gaWebUsers7d : days === 30 ? m.gaWebUsers30d : null;

  return (
    <div className="space-y-6 pb-16">
      <HeaderSection m={m} analytics={analytics} />

      {(!analytics.configured || !billingAvailable || hasQueryError) && (
        <div className="space-y-2">
          {!billingAvailable && (
            <section role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-red-900">Données Stripe indisponibles</h2>
              <p className="mt-1 text-xs text-red-800">Les indicateurs de facturation affichent « — ».</p>
            </section>
          )}
          {!analytics.configured && (
            <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-amber-900">Configuration GA4 requise</h2>
              <p className="mt-1 text-xs text-amber-800">Variables manquantes : {analytics.missingVars.join(', ')}</p>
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

      <AlertsSection m={m} />
      <AcquisitionSection report={period.report} webVisitors={webVisitors} />

      <Divider label="Comprendre le business" />
      <EngagementSection m={m} />
      <PlatformSection totals={platformTotals} />

      <Divider label="Instrumentation & diagnostics" />
      <InstrumentationSection m={m} analytics={analytics} />
    </div>
  );
}
