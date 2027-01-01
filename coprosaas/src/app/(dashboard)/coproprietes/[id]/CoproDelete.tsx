'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { Trash2, AlertTriangle, CheckCircle2 } from 'lucide-react';

interface CoproDeleteProps {
  coproprieteId: string;
  coproprieteNom: string;
}

export default function CoproDelete({ coproprieteId, coproprieteNom }: CoproDeleteProps) {
  const router = useRouter();

  const [isOpen, setIsOpen] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [deleted, setDeleted] = useState(false);
  const [mustCancel, setMustCancel] = useState(false);

  const handleDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setMustCancel(false);
    // Vérification par saisie du nom de la copropriété
    if (confirmName.trim() !== coproprieteNom) {
      setError('Le nom saisi ne correspond pas. Vérifiez la casse et les espaces.');
      setLoading(false);
      return;
    }

    // Le serveur revérifie le mot de passe et supprime fichiers puis données
    try {
      const res = await fetch(`/api/coproprietes/${coproprieteId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as { error?: string; code?: string };
        setError(data.error ?? 'Impossible de supprimer la copropriété.');
        setMustCancel(data.code === 'active_subscription');
        setLoading(false);
        return;
      }
    } catch {
      setError('Impossible de finaliser la suppression. Réessayez dans quelques instants.');
      setLoading(false);
      return;
    }

    setDeleted(true);
    setTimeout(() => {
      router.push('/coproprietes');
      router.refresh();
    }, 1500);
  };

  return (
    <>
      <button
        type="button"
        className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-red-200 bg-white px-4 py-2 text-sm font-medium text-red-600 transition-colors hover:border-red-300 hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 sm:w-56"
        onClick={() => { setIsOpen(true); setConfirmName(''); setPassword(''); setError(''); setMustCancel(false); }}
      >
        <Trash2 size={14} />
        Supprimer la copropriété
      </button>

      <Modal isOpen={isOpen} onClose={() => setIsOpen(false)} title="Supprimer la copropriété" size="md">
        {deleted ? (
          <div className="flex flex-col items-center gap-4 py-6 text-center">
            <div className="p-3 bg-green-100 rounded-full">
              <CheckCircle2 size={32} className="text-green-600" />
            </div>
            <div>
              <p className="font-semibold text-gray-900">Copropriété supprimée</p>
              <p className="text-sm text-gray-500 mt-1">Redirection en cours…</p>
            </div>
          </div>
        ) : (
        <form onSubmit={handleDelete} className="space-y-5">

          {/* Avertissement */}
          <div className="flex gap-3 p-4 bg-red-50 border border-red-200 rounded-xl">
            <AlertTriangle size={20} className="text-red-500 shrink-0 mt-0.5" />
            <div className="text-sm">
              <p className="font-semibold text-red-800 mb-1">
                Action irréversible
              </p>
              <p className="text-red-700">
                Vous êtes sur le point de supprimer définitivement la copropriété{' '}
                <strong>« {coproprieteNom} »</strong> ainsi que toutes les données associées :
              </p>
              <ul className="mt-2 space-y-0.5 text-red-600 list-disc list-inside">
                <li>Tous les copropriétaires</li>
                <li>Tous les lots</li>
                <li>Toutes les dépenses et répartitions</li>
                <li>Tous les appels de fonds</li>
                <li>Tous les incidents et travaux</li>
                <li>Toutes les assemblées générales</li>
                <li>Tous les documents</li>
              </ul>
            </div>
          </div>

          {/* Confirmation par saisie du nom */}
          <div>
            <Input
              label={`Tapez le nom de la copropriété pour confirmer : « ${coproprieteNom} »`}
              type="text"
              value={confirmName}
              onChange={(e) => setConfirmName(e.target.value)}
              placeholder={coproprieteNom}
              required
              autoFocus
            />
          </div>

          <div>
            <Input
              label="Mot de passe actuel"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Votre mot de passe"
              required
            />
          </div>

          {error && (
            <p className="text-sm text-red-600 font-medium">
              {error}
              {mustCancel && <Link href="/abonnement" className="ml-1 underline">Gérer mon abonnement</Link>}
            </p>
          )}

          <div className="flex gap-3 pt-1">
            <Button type="submit" loading={loading} variant="danger">
              Supprimer définitivement
            </Button>
            <Button type="button" variant="secondary" onClick={() => setIsOpen(false)}>
              Annuler
            </Button>
          </div>
        </form>
        )}
      </Modal>
    </>
  );
}
