import { AlertTriangle } from 'lucide-react';
import type { AdminAnalyticsMetrics } from '../metrics';
import { AlertCard, fmtNumber, SectionHeader } from '../ui';

export default function AlertsSection({ m }: { m: AdminAnalyticsMetrics }) {
  const billingHealthy = m.paymentFailed7d === 0 && m.subscriptionCancelled30d === 0 && m.trialCancelled30d === 0;

  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
      <SectionHeader icon={AlertTriangle} title="Alertes opérationnelles" subtitle="Billing · 30 derniers jours" />
      {billingHealthy ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <AlertCard label="Paiements échoués (7j)" value="0" detail="Aucun incident de paiement" level="ok" />
          <AlertCard label="Résiliations payants (30j)" value="0" detail="Aucune résiliation" level="ok" />
          <AlertCard label="Essais abandonnés (30j)" value="0" detail="Tous les essais ont converti" level="ok" />
          <AlertCard label="Billing" value="Sain" detail="Tout va bien sur les 30 derniers jours" level="ok" />
          <AlertCard
            label="Churn payants (30j)"
            value={m.churnRate30d !== null ? `${m.churnRate30d}%` : '—'}
            detail={m.activeSubscriptions > 0 ? `${m.activeSubscriptions} abonnés actifs` : 'Aucun abonné actif'}
            level={m.churnRate30d !== null && m.churnRate30d > 5 ? 'warn' : 'ok'}
          />
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <AlertCard
            label="Paiements échoués (7j)"
            value={fmtNumber(m.paymentFailed7d)}
            detail={`${fmtNumber(m.paymentFailed30d)} sur 30j`}
            level={m.paymentFailed7d > 0 ? 'error' : 'ok'}
          />
          <AlertCard
            label="Résiliations payants (30j)"
            value={fmtNumber(m.subscriptionCancelled30d)}
            detail={`${fmtNumber(m.subscriptionCancelled7d)} sur les 7 derniers jours`}
            level={m.subscriptionCancelled30d > 0 ? 'warn' : 'ok'}
          />
          <AlertCard
            label="Essais abandonnés (30j)"
            value={fmtNumber(m.trialCancelled30d)}
            detail={`${fmtNumber(m.trialCancelled7d)} sur les 7 derniers jours`}
            level={m.trialCancelled30d > 0 ? 'warn' : 'ok'}
          />
          <AlertCard
            label="Essais en cours"
            value={fmtNumber(m.activeTrials)}
            detail={m.trialToPaidRate30d !== null ? `Conv. 30j : ${m.trialToPaidRate30d}%` : 'Taux de conv. insuffisant'}
            level={m.activeTrials > 0 ? 'warn' : 'ok'}
          />
          <AlertCard
            label="Churn payants (30j)"
            value={m.churnRate30d !== null ? `${m.churnRate30d}%` : '—'}
            detail={`${m.subscriptionCancelled30d} résiliation(s) / ${m.activeSubscriptions + m.subscriptionCancelled30d} abonnés début période`}
            level={m.churnRate30d !== null && m.churnRate30d > 5 ? 'warn' : 'ok'}
          />
        </div>
      )}
    </section>
  );
}
