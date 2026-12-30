import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

import AdminEmailActionButton from '../../AdminEmailActionButton';
import { requireAdminPage } from '@/lib/admin-page';
import { emailTemplateLabel } from '@/lib/admin-email-labels';
import { buildAdminListHref } from '@/lib/admin-list-params';
import { formatDateTime } from '@/lib/utils';

type SuppressionRow = {
  email: string;
  reason: string | null;
  source: 'webhook' | 'admin';
  created_at: string;
};

type BounceRow = {
  recipient_email: string;
  template_key: string;
  created_at: string;
};

const BOUNCE_LOOKBACK_DAYS = 365;

export default async function AdminBlockedEmailAddressesPage() {
  const { admin } = await requireAdminPage();

  const sinceDate = new Date();
  sinceDate.setDate(sinceDate.getDate() - BOUNCE_LOOKBACK_DAYS);
  const since = sinceDate.toISOString();
  const [suppressionsResult, legacyResult, bouncesResult] = await Promise.all([
    admin.from('email_suppressions').select('email, reason, source, created_at').is('released_at', null).order('created_at', { ascending: false }),
    admin.from('profiles').select('email').eq('email_bounced_hard', true),
    admin
      .from('email_deliveries')
      .select('recipient_email, template_key, created_at')
      .eq('status', 'bounced')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(500),
  ]);

  const suppressions = (suppressionsResult.data ?? []) as SuppressionRow[];
  const blocked = new Set(suppressions.map((row) => row.email));
  // Anciens blocages posés uniquement sur le profil : ils restent actifs et doivent pouvoir être levés.
  const legacy = ((legacyResult.data ?? []) as Array<{ email: string | null }>)
    .map((row) => (row.email ?? '').trim().toLowerCase())
    .filter((email) => email && !blocked.has(email));
  for (const email of legacy) blocked.add(email);

  const recentBounces = new Map<string, { count: number; last: BounceRow }>();
  for (const row of (bouncesResult.data ?? []) as BounceRow[]) {
    const email = row.recipient_email.trim().toLowerCase();
    if (blocked.has(email)) continue;
    const entry = recentBounces.get(email);
    if (entry) entry.count += 1;
    else recentBounces.set(email, { count: 1, last: row });
  }

  return (
    <div className="space-y-6 pb-16">
      <Link href="/admin/emails" className="inline-flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-700">
        <ArrowLeft size={13} /> Retour aux e-mails
      </Link>

      <div>
        <h1 className="text-lg font-bold text-gray-900 sm:text-xl">Adresses bloquées</h1>
        <p className="mt-0.5 max-w-3xl text-xs text-gray-500">
          Une adresse bloquée ne reçoit plus les relances automatiques, les appels de fonds ni les rappels d’onboarding.
          Les convocations et procès-verbaux d’assemblée ne sont jamais bloqués automatiquement : un rebond reste visible dans le suivi.
          Le webhook ne bloque que les rebonds définitifs ; les rebonds temporaires restent seulement signalés.
        </p>
      </div>

      <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
        <h2 className="border-b border-gray-100 px-4 py-3 text-sm font-semibold text-gray-900">
          Bloquées ({suppressions.length + legacy.length})
        </h2>
        {suppressions.length + legacy.length === 0 ? (
          <p className="px-4 py-6 text-sm text-gray-500">Aucune adresse bloquée.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {suppressions.map((row) => (
              <li key={row.email} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-gray-900">{row.email}</p>
                  <p className="text-xs text-gray-500">
                    {row.source === 'admin' ? 'Bloquée par un admin' : 'Rebond définitif'} · {formatDateTime(row.created_at)}
                    {row.reason ? ` · ${row.reason}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <Link href={buildAdminListHref('/admin/emails', { q: row.email })} className="text-xs text-blue-700 hover:underline">Voir ses e-mails</Link>
                  <AdminEmailActionButton
                    label="Débloquer"
                    body={{ action: 'release', email: row.email }}
                    confirm={{ title: 'Débloquer cette adresse ?', description: `${row.email} pourra de nouveau recevoir les e-mails automatiques.` }}
                  />
                </div>
              </li>
            ))}
            {legacy.map((email) => (
              <li key={email} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-gray-900">{email}</p>
                  <p className="text-xs text-gray-500">Ancien blocage posé sur le profil</p>
                </div>
                <AdminEmailActionButton
                  label="Débloquer"
                  body={{ action: 'release', email }}
                  confirm={{ title: 'Débloquer cette adresse ?', description: `${email} pourra de nouveau recevoir les e-mails automatiques.` }}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
        <h2 className="border-b border-gray-100 px-4 py-3 text-sm font-semibold text-gray-900">
          Rebonds des 12 derniers mois, non bloqués ({recentBounces.size})
        </h2>
        {recentBounces.size === 0 ? (
          <p className="px-4 py-6 text-sm text-gray-500">Aucun rebond à examiner.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {[...recentBounces.entries()].map(([email, { count, last }]) => (
              <li key={email} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-gray-900">{email}</p>
                  <p className="text-xs text-gray-500">
                    {count} rebond{count > 1 ? 's' : ''} · dernier le {formatDateTime(last.created_at)} ({emailTemplateLabel(last.template_key)})
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <Link href={buildAdminListHref('/admin/emails', { q: email })} className="text-xs text-blue-700 hover:underline">Voir ses e-mails</Link>
                  <AdminEmailActionButton
                    label="Bloquer"
                    tone="danger"
                    body={{ action: 'suppress', email }}
                    confirm={{ title: 'Bloquer cette adresse ?', description: `${email} ne recevra plus les relances, appels de fonds et rappels automatiques.` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
