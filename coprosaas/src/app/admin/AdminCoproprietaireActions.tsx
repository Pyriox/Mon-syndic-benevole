// ============================================================
// Composant client : actions par copropriétaire dans la table admin
// ============================================================
'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Pencil, Loader2 } from 'lucide-react';

interface Coproprietaire {
  id: string;
  nom: string | null;
  prenom: string | null;
  raison_sociale: string | null;
  telephone: string | null;
  email: string | null;
  adresse: string | null;
  complement_adresse: string | null;
  code_postal: string | null;
  ville: string | null;
  solde: number | null;
  /** Compte lié : changer l'e-mail ou le nom de la fiche le modifie aussi. */
  user_id: string | null;
}

export default function AdminCoproprietaireActions({ cp }: { cp: Coproprietaire }) {
  const router = useRouter();
  const [editOpen,  setEditOpen]  = useState(false);
  const [loading,   setLoading]   = useState(false);
  const [done,      setDone]      = useState(false);

  // form state
  const [nom,                setNom]               = useState(cp.nom              ?? '');
  const [prenom,             setPrenom]            = useState(cp.prenom           ?? '');
  const [raisonSociale,      setRaisonSociale]     = useState(cp.raison_sociale   ?? '');
  const [telephone,          setTelephone]         = useState(cp.telephone        ?? '');
  const [email,              setEmail]             = useState(cp.email            ?? '');
  const [adresse,            setAdresse]           = useState(cp.adresse          ?? '');
  const [complementAdresse,  setComplementAdresse] = useState(cp.complement_adresse ?? '');
  const [codePostal,         setCodePostal]        = useState(cp.code_postal      ?? '');
  const [ville,              setVille]             = useState(cp.ville            ?? '');
  const [solde,              setSolde]             = useState(String(cp.solde     ?? 0));
  const [soldeReason,        setSoldeReason]       = useState('');

  const soldeChanged = solde.trim() !== '' && Number(solde) !== (cp.solde ?? 0);
  const emailChanged = email.trim().toLowerCase() !== (cp.email ?? '').trim().toLowerCase();

  const openEdit = () => {
    // reset to current values
    setNom(cp.nom              ?? '');
    setPrenom(cp.prenom        ?? '');
    setRaisonSociale(cp.raison_sociale ?? '');
    setTelephone(cp.telephone  ?? '');
    setEmail(cp.email          ?? '');
    setAdresse(cp.adresse      ?? '');
    setComplementAdresse(cp.complement_adresse ?? '');
    setCodePostal(cp.code_postal ?? '');
    setVille(cp.ville          ?? '');
    setSolde(String(cp.solde   ?? 0));
    setSoldeReason('');
    setError('');
    setDone(false);
    setEditOpen(true);
  };

  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/admin/coproprietaires', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          coproprietaireId: cp.id,
          nom,
          prenom,
          raison_sociale: raisonSociale,
          telephone,
          email,
          adresse,
          complement_adresse: complementAdresse,
          code_postal: codePostal,
          ville,
          // Envoyé seulement s'il a été modifié, pour ne pas écraser un solde qui a bougé entre-temps.
          ...(soldeChanged ? { solde: Number(solde), solde_reason: soldeReason } : {}),
        }),
      });
      if (res.ok) {
        setEditOpen(false);
        setDone(true);
        router.refresh();
      } else {
        const data = await res.json().catch(() => ({})) as { error?: string };
        setError(data.error ?? 'Une erreur est survenue.');
      }
    } catch {
      setError('Erreur réseau : vérifiez la fiche avant de réessayer.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {done && <span role="status" className="text-xs text-green-600 font-medium">✓ Modifié</span>}
      {editOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
          onClick={() => setEditOpen(false)}
        >
          <div
            className="bg-white rounded-2xl p-6 shadow-xl w-full max-w-lg mx-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-sm font-bold text-gray-900 mb-4">Modifier le copropriétaire</h2>
            <form onSubmit={handleSubmit} className="space-y-3">
              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Nom</label>
                  <input type="text" value={nom} onChange={(e) => setNom(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Prénom</label>
                  <input type="text" value={prenom} onChange={(e) => setPrenom(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Raison sociale</label>
                <input type="text" value={raisonSociale} onChange={(e) => setRaisonSociale(e.target.value)}
                  placeholder="Si société"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Email</label>
                  <input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Téléphone</label>
                  <input type="tel" value={telephone} onChange={(e) => setTelephone(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
              </div>
              {emailChanged && cp.user_id && (
                <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Cette fiche est liée à un compte : son identifiant de connexion deviendra cette adresse, immédiatement
                  et sans vérification.
                </p>
              )}
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Adresse</label>
                <input type="text" value={adresse} onChange={(e) => setAdresse(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Complément d&apos;adresse</label>
                <input type="text" value={complementAdresse} onChange={(e) => setComplementAdresse(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Code postal</label>
                  <input type="text" value={codePostal} onChange={(e) => setCodePostal(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Ville</label>
                  <input type="text" value={ville} onChange={(e) => setVille(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Solde (€)</label>
                <input type="number" step="0.01" value={solde} onChange={(e) => setSolde(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              {soldeChanged && (
                <label className="block">
                  <span className="block text-xs font-medium text-gray-700 mb-1">Motif de la correction</span>
                  <input type="text" required maxLength={500} value={soldeReason} onChange={(e) => setSoldeReason(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  <span className="block text-[11px] text-gray-500 mt-1">
                    Inscrit dans l’historique des soldes, visible par le syndic et le copropriétaire.
                  </span>
                </label>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditOpen(false)}
                  className="text-sm px-3 py-1.5 rounded-lg border border-gray-300 hover:bg-gray-50 text-gray-600 transition-colors">
                  Annuler
                </button>
                <button type="submit" disabled={loading}
                  className="text-sm px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 transition-colors flex items-center gap-1.5">
                  {loading && <Loader2 size={12} className="animate-spin" />}
                  {loading ? 'Enregistrement…' : 'Enregistrer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <button
        onClick={openEdit}
        className="p-1.5 rounded-lg text-gray-400 hover:bg-blue-50 hover:text-blue-600 transition-colors"
        title="Modifier"
      >
        <Pencil size={14} />
      </button>
    </>
  );
}
