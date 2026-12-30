// Indicateurs de délivrabilité de /admin/emails, calculés sur les envois récents.
import type { EmailDeliveryStatus } from '@/lib/email-delivery';

export type EmailStatsRow = {
  template_key: string;
  status: EmailDeliveryStatus;
  created_at: string;
};

export type EmailStatsBucket = {
  total: number;
  /** Livrés, ouverts ou cliqués. */
  delivered: number;
  /** Ouverts ou cliqués. */
  opened: number;
  /** Rebonds, plaintes et échecs. */
  incidents: number;
  /** Encore « envoyés » ou « en file » : livraison non confirmée. */
  unconfirmed: number;
};

export type EmailStats = EmailStatsBucket & {
  /** Part des envois confirmés (hors non confirmés) effectivement livrés. */
  deliveryRate: number | null;
  /** Part des e-mails livrés qui ont été ouverts (indicatif : les clients mail bloquent parfois le pixel). */
  openRate: number | null;
  /** Rebonds, plaintes et échecs rapportés aux envois confirmés. */
  incidentRate: number | null;
};

const DELIVERED = new Set<EmailDeliveryStatus>(['delivered', 'opened', 'clicked']);
const OPENED = new Set<EmailDeliveryStatus>(['opened', 'clicked']);
const INCIDENTS = new Set<EmailDeliveryStatus>(['bounced', 'complained', 'failed']);
const UNCONFIRMED = new Set<EmailDeliveryStatus>(['queued', 'sent']);

function emptyBucket(): EmailStatsBucket {
  return { total: 0, delivered: 0, opened: 0, incidents: 0, unconfirmed: 0 };
}

function addToBucket(bucket: EmailStatsBucket, status: EmailDeliveryStatus) {
  bucket.total += 1;
  if (DELIVERED.has(status)) bucket.delivered += 1;
  if (OPENED.has(status)) bucket.opened += 1;
  if (INCIDENTS.has(status)) bucket.incidents += 1;
  if (UNCONFIRMED.has(status)) bucket.unconfirmed += 1;
}

function withRates(bucket: EmailStatsBucket): EmailStats {
  const confirmed = bucket.total - bucket.unconfirmed;
  return {
    ...bucket,
    deliveryRate: confirmed > 0 ? bucket.delivered / confirmed : null,
    openRate: bucket.delivered > 0 ? bucket.opened / bucket.delivered : null,
    incidentRate: confirmed > 0 ? bucket.incidents / confirmed : null,
  };
}

/** Statistiques globales et par type sur les `days` derniers jours. */
export function computeEmailStats(rows: EmailStatsRow[], days: number, now = Date.now()) {
  const since = now - days * 86_400_000;
  const overall = emptyBucket();
  const byTemplate = new Map<string, EmailStatsBucket>();

  for (const row of rows) {
    const createdAt = Date.parse(row.created_at);
    if (!Number.isFinite(createdAt) || createdAt < since) continue;
    addToBucket(overall, row.status);
    const bucket = byTemplate.get(row.template_key) ?? emptyBucket();
    addToBucket(bucket, row.status);
    byTemplate.set(row.template_key, bucket);
  }

  return {
    overall: withRates(overall),
    byTemplate: [...byTemplate.entries()]
      .map(([templateKey, bucket]) => ({ templateKey, ...withRates(bucket) }))
      .sort((a, b) => b.total - a.total || a.templateKey.localeCompare(b.templateKey)),
  };
}

export function formatPercent(rate: number | null): string {
  return rate === null ? '—' : `${Math.round(rate * 100)} %`;
}
