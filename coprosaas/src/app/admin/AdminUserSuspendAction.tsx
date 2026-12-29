'use client';

// Composant : suspendre / réactiver un compte utilisateur
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, ShieldOff, ShieldCheck } from 'lucide-react';
import { AdminConfirmDialog } from './AdminActionDialog';

interface Props {
  userId: string;
  userEmail: string;
  isSuspended: boolean;
  hasSubscription: boolean;
}

export default function AdminUserSuspendAction({ userId, userEmail, isSuspended: initialSuspended, hasSubscription }: Props) {
  const router = useRouter();
  const [suspended, setSuspended] = useState(initialSuspended);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleToggle = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_suspend', userId }),
      });
      const data = await res.json().catch(() => ({})) as { suspended?: boolean; error?: string };
      if (res.ok) {
        setSuspended((prev) => data.suspended ?? !prev);
        router.refresh();
      } else {
        setError(data.error ?? 'Action impossible');
      }
    } catch {
      setError('Erreur réseau : rechargez la page pour vérifier l’état du compte.');
    } finally {
      setLoading(false);
      setOpen(false);
    }
  };

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        disabled={loading}
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-all disabled:opacity-60 ${
          suspended
            ? 'border-emerald-200 bg-white text-emerald-700 hover:border-emerald-300'
            : 'border-red-200 bg-white text-red-700 hover:border-red-300'
        }`}
      >
        {loading ? (
          <Loader2 size={12} className="animate-spin" />
        ) : suspended ? (
          <ShieldCheck size={12} />
        ) : (
          <ShieldOff size={12} />
        )}
        {suspended ? 'Réactiver le compte' : 'Suspendre le compte'}
      </button>
      {error && <span role="alert" className="text-xs text-red-600">{error}</span>}

      <AdminConfirmDialog
        isOpen={open}
        onClose={() => setOpen(false)}
        title={suspended ? 'Réactiver le compte' : 'Suspendre le compte'}
        description={
          suspended ? (
            <p>Réactiver le compte <strong>{userEmail}</strong> ? L&apos;utilisateur pourra se reconnecter.</p>
          ) : (
            <>
              <p>
                Suspendre <strong>{userEmail}</strong> ? Il ne pourra plus se connecter. Une session déjà ouverte
                peut rester active jusqu&apos;à son expiration (1 heure par défaut).
              </p>
              {hasSubscription && (
                <p className="mt-2 font-semibold text-red-700">
                  La suspension n&apos;arrête pas la facturation : résiliez l&apos;abonnement dans Stripe si nécessaire.
                </p>
              )}
            </>
          )
        }
        confirmLabel={suspended ? 'Réactiver' : 'Suspendre'}
        tone={suspended ? 'primary' : 'danger'}
        onConfirm={handleToggle}
        isLoading={loading}
      />
    </>
  );
}
