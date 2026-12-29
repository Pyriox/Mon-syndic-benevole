'use client';

// Composant client : actions de confirmation e-mail sur la page détail utilisateur
import { useState } from 'react';
import { KeyRound, Loader2, MailCheck, MailOpen, ShieldCheck } from 'lucide-react';
import { AdminConfirmDialog } from './AdminActionDialog';

interface Props {
  userId: string;
  userEmail: string;
  /** Un compte vérifié reçoit la bienvenue ; les autres, la confirmation. */
  isConfirmed?: boolean;
}

export default function AdminUserConfirmActions({ userId, userEmail, isConfirmed = false }: Props) {
  const [resendDone, setResendDone] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [forceDone, setForceDone] = useState(false);
  const [welcomeLoading, setWelcomeLoading] = useState(false);
  const [welcomeDone, setWelcomeDone] = useState(false);
  const [error, setError] = useState('');

  // Retourne true si l'API a répondu OK ; sinon renseigne le message d'erreur.
  const postUserAction = async (body: Record<string, unknown>): Promise<boolean> => {
    setError('');
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.ok) return true;
      const data = await res.json().catch(() => ({})) as { error?: string };
      setError(data.error ?? 'Erreur inconnue');
    } catch {
      setError('Erreur réseau');
    }
    return false;
  };

  const handleResend = async () => {
    if (resendLoading) return;
    setResendLoading(true);
    try {
      if (await postUserAction({ action: 'resend_confirmation', email: userEmail })) setResendDone(true);
    } finally {
      setResendLoading(false);
    }
  };

  const handleForceConfirm = async () => {
    setConfirmLoading(true);
    try {
      if (await postUserAction({ action: 'force_confirm', userId })) setForceDone(true);
    } finally {
      setConfirmLoading(false);
      setConfirmOpen(false);
    }
  };

  const handleResendWelcome = async () => {
    if (welcomeLoading) return;
    setWelcomeLoading(true);
    try {
      if (await postUserAction({ action: 'resend_welcome', email: userEmail, userId })) setWelcomeDone(true);
    } finally {
      setWelcomeLoading(false);
    }
  };

  const handleResetPassword = async () => {
    setResetLoading(true);
    try {
      if (await postUserAction({ action: 'reset_password', email: userEmail })) setResetDone(true);
    } finally {
      setResetLoading(false);
      setResetOpen(false);
    }
  };

  if (forceDone) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700">
        <ShieldCheck size={12} /> Compte vérifié
      </span>
    );
  }

  return (
    <>
      {isConfirmed ? (
        <>
          <button
            onClick={() => setResetOpen(true)}
            disabled={resetLoading || resetDone}
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:border-blue-300 disabled:opacity-60 transition-all"
          >
            {resetLoading ? <Loader2 size={12} className="animate-spin" /> : <KeyRound size={12} />}
            {resetDone ? 'Reset envoyé' : 'Réinitialiser le mot de passe'}
          </button>
          <button
            onClick={handleResendWelcome}
            disabled={welcomeLoading || welcomeDone}
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:border-blue-300 disabled:opacity-60 transition-all"
            title="Renvoie l'e-mail de bienvenue"
          >
            {welcomeLoading ? <Loader2 size={12} className="animate-spin" /> : <MailOpen size={12} />}
            {welcomeDone ? 'Bienvenue envoyé' : 'Renvoyer bienvenue'}
          </button>
          <AdminConfirmDialog
            isOpen={resetOpen}
            onClose={() => setResetOpen(false)}
            title="Réinitialiser le mot de passe"
            description={<p>Envoyer à <strong>{userEmail}</strong> un e-mail de réinitialisation du mot de passe ?</p>}
            confirmLabel="Envoyer l’e-mail"
            onConfirm={() => void handleResetPassword()}
            isLoading={resetLoading}
          />
        </>
      ) : (
        <>
          <button
            onClick={handleResend}
            disabled={resendLoading || resendDone}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:border-red-300 disabled:opacity-60 transition-all"
          >
            {resendLoading ? <Loader2 size={12} className="animate-spin" /> : <MailCheck size={12} />}
            {resendDone ? 'E-mail envoyé' : 'Renvoyer e-mail'}
          </button>

          <button
            onClick={() => setConfirmOpen(true)}
            disabled={confirmLoading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:border-red-300 disabled:opacity-60 transition-all"
          >
            {confirmLoading ? <Loader2 size={12} className="animate-spin" /> : <ShieldCheck size={12} />}
            Forcer vérification
          </button>
        </>
      )}
      {error && <span role="alert" className="text-xs text-red-600">{error}</span>}

      <AdminConfirmDialog
        isOpen={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Forcer la vérification"
        description={<p>Marquer <strong>{userEmail}</strong> comme vérifié sans intervention de l&apos;utilisateur ?</p>}
        confirmLabel="Vérifier le compte"
        onConfirm={handleForceConfirm}
        isLoading={confirmLoading}
      />
    </>
  );
}
