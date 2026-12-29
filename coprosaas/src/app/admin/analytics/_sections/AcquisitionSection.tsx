import Link from 'next/link';
import {
  AlertTriangle, Building2, CreditCard, ShieldCheck, ShoppingCart, TrendingUp,
  UserMinus, UserPlus, XCircle,
} from 'lucide-react';
import AdminExportLink from '../../AdminExportLink';
import { PERIOD_METRICS, PERIOD_OPTIONS, periodVariation, type PeriodCounts, type PeriodReport } from '../period';
import { fmtNumber, FunnelArrow, FunnelStep, SectionHeader, StatCard } from '../ui';

const CARDS: Record<keyof PeriodCounts, { icon: typeof UserPlus; tone: string; inverse?: boolean }> = {
  registrations: { icon: UserPlus, tone: 'bg-violet-50 text-violet-600' },
  onboarding: { icon: Building2, tone: 'bg-sky-50 text-sky-600' },
  checkouts: { icon: CreditCard, tone: 'bg-slate-100 text-slate-600' },
  trials: { icon: ShoppingCart, tone: 'bg-amber-50 text-amber-600' },
  subscriptions: { icon: ShieldCheck, tone: 'bg-emerald-50 text-emerald-600' },
  cancellations: { icon: UserMinus, tone: 'bg-orange-50 text-orange-600', inverse: true },
  trialCancellations: { icon: UserMinus, tone: 'bg-orange-50 text-orange-600', inverse: true },
  paymentFailures: { icon: XCircle, tone: 'bg-red-50 text-red-600', inverse: true },
};

/** `webVisitors` n'est fourni que pour les périodes couvertes par GA4 (7 et 30 jours). */
export default function AcquisitionSection({ report, webVisitors }: { report: PeriodReport; webVisitors: number | null }) {
  const { days, current, previous, last24h, conversion, blockedAtOnboarding } = report;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 text-xs" role="group" aria-label="Période">
          {PERIOD_OPTIONS.map((option) => (
            <Link
              key={option}
              href={`/admin/analytics?period=${option}`}
              scroll={false}
              aria-current={option === days ? 'true' : undefined}
              className={`rounded-full border px-3 py-1 font-medium ${option === days ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-400'}`}
            >
              {option} jours
            </Link>
          ))}
        </div>
        <AdminExportLink resource="analytics" params={{ period: String(days) }} />
      </div>

      <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
        <SectionHeader
          icon={TrendingUp}
          title={`Funnel d'acquisition — ${days} jours`}
          subtitle="Visiteurs web GA4 · Inscriptions · Copros créées · Essais et paiements Stripe"
        />
        {/* Scroll horizontal sur mobile, row sur sm+ */}
        <div className="-mx-1 overflow-x-auto px-1">
          <div className="flex min-w-max items-center gap-2 pt-1 pb-2">
            {webVisitors !== null && (
              <>
                <FunnelStep value={webVisitors} label="Visiteurs web" source="GA4" colorClass="border-slate-200 bg-slate-50 text-slate-700" />
                <FunnelArrow rate={null} />
              </>
            )}
            <FunnelStep value={current.registrations} label="Inscrits" source="Interne" colorClass="border-violet-200 bg-violet-50 text-violet-700" />
            <FunnelArrow rate={conversion.signupToOnboarding} />
            <FunnelStep value={current.onboarding} label="Copros créées" source="Interne" colorClass="border-sky-200 bg-sky-50 text-sky-700" />
            <FunnelArrow rate={conversion.onboardingToTrial} />
            <FunnelStep value={current.trials} label="Essais" source="Stripe" colorClass="border-amber-200 bg-amber-50 text-amber-700" />
            <FunnelArrow rate={conversion.trialToPaid} />
            <FunnelStep value={current.subscriptions} label="1ers paiements" source="Stripe" colorClass="border-emerald-200 bg-emerald-50 text-emerald-700" />
          </div>
        </div>
        {blockedAtOnboarding > 0 && (
          <div className="mt-2 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
            <AlertTriangle size={13} className="shrink-0 text-amber-500" />
            <p className="text-xs text-amber-800">
              <strong>{fmtNumber(blockedAtOnboarding)}</strong> inscrit(s) sans copro créée sur {days} jours — possible friction à l&apos;onboarding.
            </p>
          </div>
        )}
        <p className="mt-2 text-[10px] text-gray-400">
          % = part des utilisateurs entrés à l’étape précédente pendant la période qui ont atteint la suivante. Entre essais et paiements : part des essais terminés pendant la période qui ont été payés. GA4 = audience web publique.
        </p>
      </section>

      <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
        <SectionHeader icon={UserPlus} title={`Acquisition et rétention — ${days} jours`} subtitle={`Comparé aux ${days} jours précédents · logs internes et Stripe`} />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {PERIOD_METRICS.map(({ key, label }) => {
            const card = CARDS[key];
            const value = current[key];
            const prev = previous[key];
            return (
              <StatCard
                key={key}
                label={label}
                value={value === null ? '—' : fmtNumber(value)}
                hint={last24h[key] === null ? 'Stripe indisponible' : `${fmtNumber(last24h[key])} sur 24h`}
                icon={card.icon}
                tone={card.tone}
                trend={value === null || prev === null ? undefined : { current: value, prev, pct: periodVariation(value, prev) }}
                previousLabel="période préc."
                inverseTrend={card.inverse}
              />
            );
          })}
        </div>
      </section>
    </>
  );
}
