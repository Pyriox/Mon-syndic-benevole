import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ExternalLink } from 'lucide-react';

import AdminEmailActionButton from '../../AdminEmailActionButton';
import AdminEmailRetryButton from '../../AdminEmailRetryButton';
import { requireAdminPage } from '@/lib/admin-page';
import { emailStatusLabel, emailTemplateCategory, emailTemplateLabel } from '@/lib/admin-email-labels';
import { EMAIL_TROUBLE_STATUSES } from '@/lib/admin-list-filters';
import { buildAdminListHref, resolveAdminBackHref } from '@/lib/admin-list-params';
import { isRetryableEmailTemplate } from '@/lib/email-retry';
import { isUuid } from '@/lib/api-body';
import type { EmailDeliveryStatus } from '@/lib/email-delivery';
import { formatDateTime } from '@/lib/utils';

type DeliveryDetail = {
  id: string;
  provider_message_id: string | null;
  template_key: string;
  status: EmailDeliveryStatus;
  recipient_email: string;
  recipient_user_id: string | null;
  copropriete_id: string | null;
  ag_id: string | null;
  subject: string | null;
  legal_event_type: string | null;
  legal_reference: string | null;
  created_at: string;
  sent_at: string | null;
  delivered_at: string | null;
  opened_at: string | null;
  clicked_at: string | null;
  failed_at: string | null;
  bounced_at: string | null;
  complained_at: string | null;
  last_error: string | null;
  retry_count: number;
  next_retry_at: string | null;
  acknowledged_at: string | null;
};

type EventRow = {
  id: string;
  provider_event: string;
  occurred_at: string;
};

const EVENT_LABELS: Record<string, string> = {
  sent: 'Envoyé au fournisseur',
  delivered: 'Livré dans la boîte du destinataire',
  delivery_delayed: 'Livraison retardée',
  opened: 'Ouvert',
  clicked: 'Lien cliqué',
  bounced: 'Rebond',
  complained: 'Signalé comme indésirable',
  failed: 'Échec d’envoi',
  suppressed: 'Adresse supprimée par le fournisseur',
};

function eventLabel(providerEvent: string): string {
  const key = providerEvent.replace(/^email\./, '');
  return EVENT_LABELS[key] ?? providerEvent;
}

export default async function AdminEmailDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string }>;
}) {
  const { id } = await params;
  const { from } = await searchParams;
  const { admin } = await requireAdminPage();
  if (!isUuid(id)) notFound();

  const { data } = await admin
    .from('email_deliveries')
    .select('id, provider_message_id, template_key, status, recipient_email, recipient_user_id, copropriete_id, ag_id, subject, legal_event_type, legal_reference, created_at, sent_at, delivered_at, opened_at, clicked_at, failed_at, bounced_at, complained_at, last_error, retry_count, next_retry_at, acknowledged_at')
    .eq('id', id)
    .maybeSingle();
  const delivery = data as DeliveryDetail | null;
  if (!delivery) notFound();

  const email = delivery.recipient_email.trim().toLowerCase();
  const [eventsResult, coproResult, profileResult, suppressionResult] = await Promise.all([
    admin.from('email_delivery_events').select('id, provider_event, occurred_at').eq('delivery_id', id).order('occurred_at', { ascending: true }),
    delivery.copropriete_id ? admin.from('coproprietes').select('id, nom').eq('id', delivery.copropriete_id).maybeSingle() : Promise.resolve({ data: null }),
    delivery.recipient_user_id ? admin.from('profiles').select('id, full_name, email').eq('id', delivery.recipient_user_id).maybeSingle() : Promise.resolve({ data: null }),
    admin.from('email_suppressions').select('email, reason, created_at').eq('email', email).is('released_at', null).maybeSingle(),
  ]);

  const events = (eventsResult.data ?? []) as EventRow[];
  const copro = coproResult.data as { id: string; nom: string | null } | null;
  const profile = profileResult.data as { id: string; full_name: string | null; email: string | null } | null;
  const suppression = suppressionResult.data as { email: string; reason: string | null; created_at: string } | null;

  const backHref = resolveAdminBackHref(from, '/admin/emails');
  const isIncident = EMAIL_TROUBLE_STATUSES.includes(delivery.status);
  const canRetry = delivery.status === 'failed' && isRetryableEmailTemplate(delivery.template_key);

  const milestones: Array<[string, string | null]> = [
    ['Créé', delivery.created_at],
    ['Envoyé', delivery.sent_at],
    ['Livré', delivery.delivered_at],
    ['Ouvert', delivery.opened_at],
    ['Cliqué', delivery.clicked_at],
    ['Échec', delivery.failed_at],
    ['Rebond', delivery.bounced_at],
    ['Plainte', delivery.complained_at],
  ];

  return (
    <div className="space-y-6 pb-16">
      <Link href={backHref} className="inline-flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-700">
        <ArrowLeft size={13} /> {from ? 'Retour à la liste filtrée' : 'Retour aux e-mails'}
      </Link>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-lg font-bold text-gray-900 sm:text-xl">{emailTemplateLabel(delivery.template_key)}</h1>
          <p className="mt-0.5 text-xs text-gray-500">
            {delivery.legal_event_type ?? emailTemplateCategory(delivery.template_key)} · {emailStatusLabel(delivery.status)}
            {delivery.acknowledged_at && ` · traité le ${formatDateTime(delivery.acknowledged_at)}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canRetry && <AdminEmailRetryButton deliveryId={delivery.id} />}
          {isIncident && !delivery.acknowledged_at && (
            <AdminEmailActionButton label="Marquer comme traité" body={{ action: 'acknowledge', deliveryId: delivery.id }} />
          )}
          {delivery.provider_message_id && (
            <a
              href={`https://resend.com/emails/${delivery.provider_message_id}`}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Voir dans Resend <ExternalLink size={13} />
            </a>
          )}
        </div>
      </div>

      {suppression && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          Cette adresse est bloquée pour les envois automatiques depuis le {formatDateTime(suppression.created_at)}
          {suppression.reason ? ` (${suppression.reason})` : ''}.{' '}
          <Link href="/admin/emails/adresses" className="font-medium underline">Gérer les adresses bloquées</Link>
        </div>
      )}

      {delivery.last_error && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-medium">Dernière erreur</p>
          <p className="mt-1">{delivery.last_error}</p>
          {delivery.next_retry_at && <p className="mt-1 text-xs">Relance possible : {formatDateTime(delivery.next_retry_at)} · {delivery.retry_count} tentative(s)</p>}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-gray-900">Envoi</h2>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex justify-between gap-4"><dt className="text-gray-500">Destinataire</dt><dd className="text-right text-gray-900">{profile?.full_name ? `${profile.full_name} · ` : ''}{delivery.recipient_email}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-gray-500">Sujet</dt><dd className="text-right text-gray-900">{delivery.subject ?? '—'}</dd></div>
            {delivery.legal_reference && <div className="flex justify-between gap-4"><dt className="text-gray-500">Référence</dt><dd className="text-right text-gray-900">{delivery.legal_reference}</dd></div>}
            {copro && (
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500">Copropriété</dt>
                <dd className="text-right">
                  <Link href={`/admin/coproprietes/${copro.id}`} className="text-blue-700 hover:underline">{copro.nom ?? 'Ouvrir'}</Link>
                </dd>
              </div>
            )}
            {delivery.ag_id && <div className="flex justify-between gap-4"><dt className="text-gray-500">Assemblée</dt><dd className="text-right text-gray-600">Liée à une assemblée générale</dd></div>}
          </dl>
          <div className="mt-4 flex flex-wrap gap-3 text-xs">
            {delivery.recipient_user_id && (
              <>
                <Link href={`/admin/utilisateurs/${delivery.recipient_user_id}?from=emails`} className="text-blue-700 hover:underline">Fiche utilisateur</Link>
                <Link href={buildAdminListHref('/admin/emails', { user: delivery.recipient_user_id })} className="text-blue-700 hover:underline">Tous ses e-mails</Link>
              </>
            )}
            {delivery.copropriete_id && (
              <Link href={buildAdminListHref('/admin/emails', { copro: delivery.copropriete_id })} className="text-blue-700 hover:underline">E-mails de cette copropriété</Link>
            )}
            <Link href={buildAdminListHref('/admin/emails', { q: delivery.recipient_email })} className="text-blue-700 hover:underline">E-mails à cette adresse</Link>
          </div>
        </section>

        <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-gray-900">Étapes enregistrées</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {milestones.filter(([, value]) => value).map(([label, value]) => (
              <li key={label} className="flex justify-between gap-4"><span className="text-gray-500">{label}</span><span className="text-gray-900">{formatDateTime(value as string)}</span></li>
            ))}
          </ul>
        </section>
      </div>

      <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-semibold text-gray-900">Événements du fournisseur</h2>
        {events.length === 0 ? (
          <p className="mt-3 text-sm text-gray-500">
            Aucun événement reçu par le webhook pour cet envoi (les statuts ont pu être rattrapés par la synchronisation quotidienne).
          </p>
        ) : (
          <ol className="mt-3 space-y-2 border-l border-gray-200 pl-4 text-sm">
            {events.map((event) => (
              <li key={event.id} className="flex flex-wrap justify-between gap-2">
                <span className="text-gray-900">{eventLabel(event.provider_event)}</span>
                <span className="text-xs text-gray-500">{formatDateTime(event.occurred_at)}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
