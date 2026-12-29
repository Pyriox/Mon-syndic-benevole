import { AlertTriangle } from 'lucide-react';
import type { AdminAnalyticsMetrics } from '../metrics';
import { AlertCard, fmtNumber, SectionHeader } from '../ui';

export default function AlertsSection({ m }: { m: AdminAnalyticsMetrics }) {
  const show = (value: number | null) => (value === null ? '—' : fmtNumber(value));
  // Une valeur indisponible ne doit jamais s'afficher en vert.
  const warnUnlessZero = (value: number | null) => (value === 0 ? 'ok' : 'warn');
  const { churn, trialConversion } = m;

  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
      <SectionHeader icon={AlertTriangle} title="Alertes opérationnelles" subtitle="Billing · 30 derniers jours" />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
        <AlertCard
          label="Paiements échoués (7j)"
          value={fmtNumber(m.paymentFailed7d)}
          detail={`${fmtNumber(m.paymentFailed30d)} sur 30j`}
          level={m.paymentFailed7d > 0 ? 'error' : m.paymentFailed30d > 0 ? 'warn' : 'ok'}
        />
        <AlertCard
          label="Résiliations payants (30j)"
          value={show(m.subscriptionCancelled30d)}
          detail={`${show(m.subscriptionCancelled7d)} sur les 7 derniers jours`}
          level={warnUnlessZero(m.subscriptionCancelled30d)}
        />
        <AlertCard
          label="Essais abandonnés (30j)"
          value={show(m.trialCancelled30d)}
          detail={`${show(m.trialCancelled7d)} sur les 7 derniers jours`}
          level={warnUnlessZero(m.trialCancelled30d)}
        />
        <AlertCard
          label="Essais en cours"
          value={fmtNumber(m.activeTrials)}
          detail={trialConversion && trialConversion.finished > 0 ? `Conv. 90j : ${trialConversion.rate}%` : 'Aucun essai terminé sur 90j'}
          level="ok"
        />
        <AlertCard
          label="Churn payants (30j)"
          value={churn && churn.atStart > 0 ? `${churn.rate}%` : '—'}
          detail={churn ? `${churn.churned} résilié(s) / ${churn.atStart} client(s) payant(s) il y a 30j` : 'Stripe indisponible'}
          level={!churn || churn.rate > 5 ? 'warn' : 'ok'}
        />
      </div>
    </section>
  );
}
