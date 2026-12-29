'use client';

import { RefreshCw } from 'lucide-react';
import { useEffect, useState, useTransition } from 'react';
import { refreshAnalyticsData } from './actions';

export function RefreshButton({ fetchedAt }: { fetchedAt: string }) {
  const [pending, startTransition] = useTransition();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(interval);
  }, []);

  function handleRefresh() {
    startTransition(() => refreshAnalyticsData());
  }

  // `now` peut précéder des données tout juste rafraîchies : l'âge reste positif.
  const ageMs = Math.max(0, now - Date.parse(fetchedAt));
  const ageMin = Math.floor(ageMs / 60_000);
  // GA4 est mis en cache 15 minutes.
  const stale = ageMin >= 15;

  return (
    <button
      type="button"
      onClick={handleRefresh}
      disabled={pending}
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-wait ${
        stale
          ? 'bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
          : 'bg-white/10 text-slate-300 hover:bg-white/20'
      }`}
    >
      <RefreshCw size={11} className={pending ? 'animate-spin' : ''} />
      {pending
        ? 'Actualisation…'
        : stale
          ? `GA4 ${ageMin} min · Actualiser`
          : `GA4 : màj il y a ${ageMin === 0 ? '< 1' : ageMin} min`}
    </button>
  );
}
