import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import type { Ga4AdminAnalytics } from '@/lib/ga4-admin';
import { RefreshButton } from '../RefreshButton';

const EXTERNAL_LINKS = [
  { href: 'https://analytics.google.com', label: 'GA4' },
  { href: 'https://tagmanager.google.com', label: 'GTM' },
  { href: 'https://dashboard.stripe.com', label: 'Stripe' },
];

export default function PageHeader({ analytics }: { analytics: Ga4AdminAnalytics }) {
  return (
    <header className="rounded-2xl border border-gray-200 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 p-5 text-white shadow-sm">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-indigo-200">Analytics · Admin</p>
          <h1 className="mt-1 text-2xl font-bold">Acquisition et usage</h1>
          <p className="mt-2 text-sm text-slate-300">
            Revenus, abonnements et impayés : <Link href="/admin/dashboard" className="underline hover:text-white">tableau de bord</Link>.
          </p>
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
          </div>
        </div>
      </div>
    </header>
  );
}
