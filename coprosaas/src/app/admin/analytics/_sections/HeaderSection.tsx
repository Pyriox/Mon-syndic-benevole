import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import type { Ga4AdminAnalytics } from '@/lib/ga4-admin';
import type { AdminAnalyticsMetrics } from '../metrics';
import { RefreshButton } from '../RefreshButton';
import { fmtEur, fmtNumber } from '../ui';

const EXTERNAL_LINKS = [
  { href: 'https://analytics.google.com', label: 'GA4' },
  { href: 'https://tagmanager.google.com', label: 'GTM' },
  { href: 'https://dashboard.stripe.com', label: 'Stripe' },
];

export default function HeaderSection({ m, analytics }: { m: AdminAnalyticsMetrics; analytics: Ga4AdminAnalytics }) {
  return (
    <header className="rounded-2xl border border-gray-200 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 p-5 text-white shadow-sm">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-indigo-200">Analytics · Admin</p>
          <h1 className="mt-1 text-2xl font-bold">Pilotage SaaS</h1>
          <div className="mt-3 flex flex-wrap gap-4 text-sm">
            <div>
              <p className="text-slate-400 text-[10px] uppercase tracking-wide">ARR estimé</p>
              <p className="font-bold text-emerald-300">{fmtEur(m.arrEstimate)}/an</p>
            </div>
            <div>
              <p className="text-slate-400 text-[10px] uppercase tracking-wide">MRR estimé</p>
              <p className="font-bold text-emerald-200">{fmtEur(m.mrrEstimate)}/mois</p>
            </div>
            <div>
              <p className="text-slate-400 text-[10px] uppercase tracking-wide">Abonnements actifs</p>
              <p className="font-bold text-white">{fmtNumber(m.activeSubscriptions)}</p>
              {m.unpricedSubscriptions > 0 && (
                <p className="text-[10px] text-amber-300" title="Plan sans tarif connu : exclu du MRR/ARR">
                  dont {fmtNumber(m.unpricedSubscriptions)} sans tarif
                </p>
              )}
            </div>
            <div>
              <p className="text-slate-400 text-[10px] uppercase tracking-wide">Essais en cours</p>
              <p className="font-bold text-amber-300">{fmtNumber(m.activeTrials)}</p>
            </div>
            <div>
              <p className="text-slate-400 text-[10px] uppercase tracking-wide">Conv. essai→payant (30j)</p>
              <p className="font-bold text-indigo-300">{m.trialToPaidRate30d !== null ? `${m.trialToPaidRate30d}%` : '—'}</p>
            </div>
            <div>
              <p className="text-slate-400 text-[10px] uppercase tracking-wide">Churn payants (30j)</p>
              <p className={`font-bold ${m.churnRate30d !== null && m.churnRate30d > 5 ? 'text-red-300' : 'text-slate-200'}`}>
                {m.churnRate30d !== null ? `${m.churnRate30d}%` : '—'}
              </p>
            </div>
            <div>
              <p className="text-slate-400 text-[10px] uppercase tracking-wide">Essais abandonnés (30j)</p>
              <p className={`font-bold ${m.trialCancelled30d > 0 ? 'text-orange-300' : 'text-slate-200'}`}>
                {fmtNumber(m.trialCancelled30d)}
              </p>
            </div>
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <div className="flex flex-wrap gap-2">
            {EXTERNAL_LINKS.map((link) => (
              <Link key={link.href} href={link.href} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-sm font-medium text-white hover:bg-white/15">
                {link.label} <ExternalLink size={13} />
              </Link>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 text-xs text-slate-300">
            <span className="rounded-full bg-white/10 px-2.5 py-1">GA4 : {analytics.propertyId ?? 'non configurée'}</span>
            <RefreshButton fetchedAt={analytics.fetchedAt} />
            {analytics.error && (
              <span className="rounded-full bg-red-500/30 px-2.5 py-1 text-red-200">
                Erreur GA4 : {analytics.error.slice(0, 60)}
              </span>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
