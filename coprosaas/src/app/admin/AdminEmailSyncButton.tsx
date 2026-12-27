'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';

export default function AdminEmailSyncButton() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const handleSync = async () => {
    setLoading(true);
    setMessage(null);
    try {
      const response = await fetch('/api/admin/emails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync' }),
      });
      const data = await response.json().catch(() => ({})) as { error?: string; imported?: number; updated?: number; failed?: number };
      if (!response.ok) {
        setMessage({ tone: 'error', text: data.error ?? 'Synchronisation impossible' });
      } else {
        const failed = data.failed ? ` · ${data.failed} non vérifié(s)` : '';
        setMessage({ tone: 'ok', text: `${data.imported ?? 0} importé(s) · ${data.updated ?? 0} mis à jour${failed}` });
      }
      router.refresh();
    } catch {
      setMessage({ tone: 'error', text: 'Erreur réseau' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex items-center gap-2">
      {message && (
        <span role="status" className={`text-xs ${message.tone === 'ok' ? 'text-green-700' : 'text-red-600'}`}>{message.text}</span>
      )}
      <button
        type="button"
        onClick={handleSync}
        disabled={loading}
        className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
      >
        <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
        {loading ? 'Synchronisation…' : 'Synchroniser'}
      </button>
    </div>
  );
}
