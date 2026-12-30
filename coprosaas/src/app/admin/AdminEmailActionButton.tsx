'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { AdminConfirmDialog } from './AdminActionDialog';

type Props = {
  label: string;
  body: Record<string, unknown>;
  /** Question de confirmation : sans elle, l'action part au clic. */
  confirm?: { title: string; description: string };
  tone?: 'neutral' | 'danger';
};

/** Action unitaire sur /api/admin/emails (traité, blocage, déblocage d'adresse). */
export default function AdminEmailActionButton({ label, body, confirm, tone = 'neutral' }: Props) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');

  const run = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/admin/emails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (response.ok) {
        router.refresh();
      } else {
        const data = await response.json().catch(() => ({})) as { error?: string };
        setError(data.error ?? 'Action impossible');
      }
    } catch {
      setError('Erreur réseau');
    } finally {
      setLoading(false);
      setConfirming(false);
    }
  };

  const toneClass = tone === 'danger'
    ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
    : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50';

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={loading}
        onClick={() => (confirm ? setConfirming(true) : void run())}
        className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${toneClass}`}
      >
        {loading && <Loader2 size={12} className="animate-spin" />}
        {label}
      </button>
      {error && <span role="alert" className="text-xs text-red-600">{error}</span>}
      {confirm && (
        <AdminConfirmDialog
          isOpen={confirming}
          onClose={() => setConfirming(false)}
          title={confirm.title}
          description={confirm.description}
          confirmLabel="Confirmer"
          onConfirm={() => void run()}
          isLoading={loading}
        />
      )}
    </span>
  );
}
