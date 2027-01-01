// ============================================================
// Client Components : Ajouter, Modifier, Supprimer un copropriétaire
// ============================================================
'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/lazy-client';
import { logCurrentUserEvent } from '@/lib/actions/log-user-event';
import { revalidateCoproFinance } from '@/lib/actions/revalidate-copro-finance';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import Input from '@/components/ui/Input';
import Select from '@/components/ui/Select';
import Textarea from '@/components/ui/Textarea';
import { setCoproprietaireBalanceManually } from '@/lib/coproprietaire-balance';
import { libelleSolde, sensDuSolde, soldeDepuisSaisie, type SensSolde } from '@/lib/balance';
import { Mail, UserPlus, Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

const SENS_OPTIONS = [
  { value: 'du', label: 'Il doit de l’argent' },
  { value: 'avoir', label: 'Il a un avoir' },
];

interface Copropriete {
  id: string;
  nom: string;
}

export interface CoproprietaireListItem {
  id: string;
  nom: string | null;
  prenom: string | null;
  raison_sociale: string | null;
  email: string;
  telephone: string | null;
  adresse: string | null;
  code_postal: string | null;
  ville: string | null;
  solde: number;
  user_id: string | null;
}

interface CoproprietaireActionsProps {
  coproprietes: Copropriete[];
  showLabel?: boolean;
  onAdded?: (coproprietaire: CoproprietaireListItem, selectedLotIds: string[]) => void;
}

export default function CoproprietaireActions({ coproprietes, showLabel, onAdded }: CoproprietaireActionsProps) {
  const router = useRouter();
  const supabase = createClient();

  const [isOpen, setIsOpen] = useState(false);

  // ---- Formulaire «Ajouter» ----
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lots, setLots] = useState<{ id: string; numero: string; coproprietaire_id: string | null }[]>([]);
  const [selectedLotIds, setSelectedLotIds] = useState<string[]>([]);
  const [isSci, setIsSci] = useState(false);
  const [formData, setFormData] = useState({
    copropriete_id: coproprietes[0]?.id ?? '',
    nom: '',
    prenom: '',
    email: '',
    telephone: '',
    adresse: '',
    complement_adresse: '',
    code_postal: '',
    ville: '',
    raison_sociale: '',
    solde_reprise: '',
    solde_sens: 'du',
    solde_reason: '',
  });

  useEffect(() => {
    if (!formData.copropriete_id || !isOpen) return;
    const fetchLots = async () => {
      setSelectedLotIds([]);
      const { data } = await supabase.from('lots').select('id, numero, coproprietaire_id').eq('copropriete_id', formData.copropriete_id).order('numero');
      setLots(data ?? []);
    };
    fetchLots();
  }, [formData.copropriete_id, isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setFormData((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const toggleLot = (lotId: string) => {
    setSelectedLotIds((prev) =>
      prev.includes(lotId) ? prev.filter((id) => id !== lotId) : [...prev, lotId]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    const initialBalance = soldeDepuisSaisie(parseFloat(formData.solde_reprise) || 0, formData.solde_sens as SensSolde);
    if (Math.abs(initialBalance) > 0.004 && !formData.solde_reason.trim()) {
      setError('Indiquez un motif pour enregistrer un solde de reprise non nul.');
      setLoading(false);
      return;
    }

    const { data: cp, error: dbError } = await supabase
      .from('coproprietaires')
      .insert({
        copropriete_id: formData.copropriete_id,
        lot_id: selectedLotIds[0] ?? null,
        nom: formData.nom.trim() || null,
        prenom: formData.prenom.trim() || null,
        raison_sociale: isSci ? formData.raison_sociale.trim() || null : null,
        email: formData.email.trim().toLowerCase(),
        telephone: formData.telephone.trim() || null,
        adresse: formData.adresse.trim() || null,
        complement_adresse: formData.complement_adresse.trim() || null,
        code_postal: formData.code_postal.trim() || null,
        ville: formData.ville.trim() || null,
        solde: 0,
        user_id: null,
      })
      .select('id')
      .single();

    if (dbError || !cp) { setError('Erreur : ' + (dbError?.message ?? 'inconnue')); setLoading(false); return; }

    if (Math.abs(initialBalance) > 0.004) {
      const { error: balanceError } = await setCoproprietaireBalanceManually(supabase, {
        coproprietaireId: cp.id,
        newBalance: initialBalance,
        reason: formData.solde_reason,
        label: 'Solde de reprise à l’ouverture',
        sourceType: 'solde_initial',
        metadata: { createdFrom: 'coproprietaire_add' },
      });

      if (balanceError) {
        const { error: rollbackError } = await supabase.from('coproprietaires').delete().eq('id', cp.id);
        setError(rollbackError
          ? `Fiche créée, mais le solde de reprise n’a pas été enregistré (${balanceError.message}). Actualisez la page puis modifiez la fiche.`
          : balanceError.message);
        setLoading(false);
        return;
      }
    }

    let assignedLots = selectedLotIds;
    if (selectedLotIds.length) {
      const { error: lotsError } = await supabase.from('lots').update({ coproprietaire_id: cp.id }).in('id', selectedLotIds);
      if (lotsError) {
        assignedLots = [];
        toast.error('Copropriétaire ajouté, mais ses lots n’ont pas été associés. Modifiez la fiche pour réessayer.');
      }
    }
    await revalidateCoproFinance(formData.copropriete_id);
    // Log événement (fire-and-forget via action serveur)
    const nom = [formData.prenom?.trim(), formData.nom?.trim()].filter(Boolean).join(' ') || formData.raison_sociale?.trim() || formData.email;
    void logCurrentUserEvent({
      eventType: 'coproprietaire_added',
      label: `Copropriétaire ajouté — ${nom}`,
      coproprieteId: formData.copropriete_id,
      metadata: {
        coproId: formData.copropriete_id,
        coproprietaireId: cp.id,
        selectedLotIds,
        coproprietaire: {
          nom: formData.nom.trim() || null,
          prenom: formData.prenom.trim() || null,
          raison_sociale: isSci ? formData.raison_sociale.trim() || null : null,
          email: formData.email.trim().toLowerCase(),
          telephone: formData.telephone.trim() || null,
          adresse: formData.adresse.trim() || null,
          complement_adresse: formData.complement_adresse.trim() || null,
          code_postal: formData.code_postal.trim() || null,
          ville: formData.ville.trim() || null,
          solde_reprise: initialBalance,
        },
      },
    }).catch(() => undefined);
    const nextCoproprietaire: CoproprietaireListItem = {
      id: cp.id,
      nom: formData.nom.trim() || null,
      prenom: formData.prenom.trim() || null,
      raison_sociale: isSci ? formData.raison_sociale.trim() || null : null,
      email: formData.email.trim().toLowerCase(),
      telephone: formData.telephone.trim() || null,
      adresse: formData.adresse.trim() || null,
      code_postal: formData.code_postal.trim() || null,
      ville: formData.ville.trim() || null,
      solde: initialBalance,
      user_id: null,
    };

    setIsOpen(false);
    setLoading(false);
    setFormData({ copropriete_id: coproprietes[0]?.id ?? '', nom: '', prenom: '', email: '', telephone: '', adresse: '', complement_adresse: '', code_postal: '', ville: '', raison_sociale: '', solde_reprise: '', solde_sens: 'du', solde_reason: '' });
    setIsSci(false);
    setSelectedLotIds([]);
    toast.success('Copropriétaire ajouté.');
    if (onAdded) {
      onAdded(nextCoproprietaire, assignedLots);
    } else {
      router.refresh();
    }
  };

  const handleClose = () => {
    setIsOpen(false);
    setError('');
    setSelectedLotIds([]);
    setIsSci(false);
    setFormData({ copropriete_id: coproprietes[0]?.id ?? '', nom: '', prenom: '', email: '', telephone: '', adresse: '', complement_adresse: '', code_postal: '', ville: '', raison_sociale: '', solde_reprise: '', solde_sens: 'du', solde_reason: '' });
  };

  return (
    <>
      <Button onClick={() => { handleClose(); setIsOpen(true); }} size={showLabel ? 'md' : 'sm'}>
        <UserPlus size={16} /> {showLabel ? 'Ajouter un copropriétaire' : 'Ajouter'}
      </Button>

      <Modal isOpen={isOpen} onClose={handleClose} title="Ajouter un copropriétaire" size="lg">
        <form onSubmit={handleSubmit} className="space-y-3">
          {lots.length > 0 && (
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1.5">
                Lots associés <span className="text-gray-400 font-normal">(optionnel)</span>
              </label>
              <div className="grid grid-cols-2 gap-1.5 max-h-24 overflow-y-auto border border-gray-200 rounded-lg p-1.5">
                {lots.map((lot) => {
                  const isTaken = !!lot.coproprietaire_id;
                  return (
                    <label
                      key={lot.id}
                      className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-sm ${
                        isTaken ? 'opacity-40 cursor-not-allowed' : 'hover:bg-gray-50 cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedLotIds.includes(lot.id)}
                        onChange={() => !isTaken && toggleLot(lot.id)}
                        disabled={isTaken}
                        className="rounded text-blue-600"
                      />
                      <span className="text-gray-700">Lot {lot.numero}{isTaken ? ' · attribué' : ''}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
            <input type="checkbox" checked={isSci} onChange={(e) => setIsSci(e.target.checked)} className="rounded text-blue-600" />
            Personne morale / SCI
          </label>
          {isSci ? (
            <>
              <Input label="Raison sociale" name="raison_sociale" value={formData.raison_sociale} onChange={handleChange} required />
              <div className="grid grid-cols-2 gap-3">
                <Input label="Prénom du représentant" name="prenom" value={formData.prenom} onChange={handleChange} placeholder="Jean" />
                <Input label="Nom du représentant" name="nom" value={formData.nom} onChange={handleChange} placeholder="Dupont" />
              </div>
            </>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <Input label="Prénom" name="prenom" value={formData.prenom} onChange={handleChange} required={!isSci} />
              <Input label="Nom" name="nom" value={formData.nom} onChange={handleChange} required={!isSci} />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Input label="Email" name="email" type="email" value={formData.email} onChange={handleChange} required />
            <Input label="Téléphone" name="telephone" type="tel" value={formData.telephone} onChange={handleChange} placeholder="06 12 34 56 78" />
          </div>
          <Input label="Adresse" name="adresse" value={formData.adresse} onChange={handleChange} required placeholder="12 rue de la Paix" />
          <Input label="Complément d'adresse" name="complement_adresse" value={formData.complement_adresse} onChange={handleChange} placeholder="Apt, bât., étage…" />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Code postal" name="code_postal" value={formData.code_postal} onChange={handleChange} required placeholder="75001" />
            <Input label="Ville" name="ville" value={formData.ville} onChange={handleChange} required />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input label="Solde à la reprise (€)" name="solde_reprise" type="number" min="0" step="0.01" value={formData.solde_reprise} onChange={handleChange} placeholder="0.00 — facultatif" />
            <Select label="Sens du solde" name="solde_sens" value={formData.solde_sens} onChange={handleChange} options={SENS_OPTIONS} />
          </div>
          {Math.abs(parseFloat(formData.solde_reprise) || 0) > 0.004 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 space-y-3">
              <p className="text-sm font-semibold text-slate-900">Traçabilité du solde de reprise</p>
              <p className="text-xs text-slate-600">
                Ce montant sera enregistré dans l&apos;historique financier du copropriétaire avec son motif, horodaté automatiquement à la date du jour.
              </p>
              <Textarea label="Motif" name="solde_reason" value={formData.solde_reason} onChange={handleChange} required placeholder="Ex. reprise de comptabilité, report de l’ancien syndic, correction d’ouverture…" />
            </div>
          )}
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex gap-3 pt-1">
            <Button type="submit" loading={loading}>Ajouter</Button>
            <Button type="button" variant="secondary" onClick={handleClose}>Annuler</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

// ============================================================
// Inviter un copropriétaire non inscrit par email
// ============================================================
interface CoproprietaireInviteProps {
  coproprietaireId: string;
  displayName: string;
  /** Une invitation est déjà en attente : le bouton la renvoie. */
  resend?: boolean;
}

export function CoproprietaireInvite({ coproprietaireId, displayName, resend = false }: CoproprietaireInviteProps) {
  const [state, setState] = useState<'idle' | 'loading' | 'sent' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  const handleInvite = async () => {
    setState('loading');
    setErrorMsg('');
    try {
      const res = await fetch('/api/invitations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ coproprietaire_id: coproprietaireId }),
      });
      const data = await res.json().catch(() => ({})) as { error?: string; emailSent?: boolean; emailWarning?: string };
      if (!res.ok || !data.emailSent) {
        setErrorMsg(data.error ?? data.emailWarning ?? "Erreur d'envoi");
        setState('error');
        return;
      }
      setState('sent');
    } catch {
      setErrorMsg('Erreur réseau.');
      setState('error');
    }
  };

  if (state === 'sent') {
    return (
      <span role="status" className="inline-flex min-h-8 items-center gap-1 text-xs text-green-600 font-medium px-2">
        ✓ Invitation envoyée
      </span>
    );
  }

  const label = state === 'error' ? 'Réessayer' : resend ? 'Renvoyer' : 'Inviter';

  return (
    <div className="flex flex-col gap-0.5">
      <button
        type="button"
        onClick={handleInvite}
        disabled={state === 'loading'}
        title={resend ? `Renvoyer l’invitation à ${displayName}` : `Inviter ${displayName} par email`}
        className="inline-flex min-h-8 items-center gap-1 px-2.5 text-xs font-medium text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors disabled:opacity-60"
      >
        <Mail size={12} />
        {state === 'loading' ? 'Envoi…' : label}
      </button>
      {state === 'error' && <p role="alert" className="text-xs text-red-600 leading-tight max-w-[220px]">{errorMsg}</p>}
    </div>
  );
}

// ============================================================
// Modifier un copropriétaire existant
// ============================================================
interface CoproprietaireEditProps {
  coproprieteId?: string;
  coproprietaire: {
    id: string;
    nom: string | null;
    prenom: string | null;
    email: string;
    telephone: string | null;
    adresse: string | null;
    code_postal: string | null;
    ville: string | null;
    raison_sociale?: string | null;
    solde: number;
    user_id?: string | null;
  };
  lots: { id: string; numero: string; coproprietaire_id?: string | null }[];
  assignedLotIds: string[];
  onSaved?: (coproprietaire: CoproprietaireListItem, selectedLotIds: string[]) => void;
}

export function CoproprietaireEdit({ coproprieteId, coproprietaire, lots, assignedLotIds, onSaved }: CoproprietaireEditProps) {
  const router = useRouter();
  const supabase = createClient();
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [isSci, setIsSci] = useState(!!coproprietaire.raison_sociale);

  const initialSoldeFields = () => ({
    soldeMontant: Math.abs(coproprietaire.solde) > 0.004 ? String(Math.abs(coproprietaire.solde)) : '0',
    soldeSens: (sensDuSolde(coproprietaire.solde) === 'avoir' ? 'avoir' : 'du') as string,
  });

  const [formData, setFormData] = useState({
    nom: coproprietaire.nom ?? '',
    prenom: coproprietaire.prenom ?? '',
    raison_sociale: coproprietaire.raison_sociale ?? '',
    email: coproprietaire.email,
    telephone: coproprietaire.telephone ?? '',
    adresse: coproprietaire.adresse ?? '',
    code_postal: coproprietaire.code_postal ?? '',
    ville: coproprietaire.ville ?? '',
    ...initialSoldeFields(),
    solde_reason: '',
  });
  const [selectedLotIds, setSelectedLotIds] = useState<string[]>(assignedLotIds);
  const nextSolde = soldeDepuisSaisie(parseFloat(formData.soldeMontant) || 0, formData.soldeSens as SensSolde);
  const soldeChanged = Math.abs(nextSolde - coproprietaire.solde) > 0.004;

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setFormData((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const toggleLot = (lotId: string) => {
    setSelectedLotIds((prev) =>
      prev.includes(lotId) ? prev.filter((id) => id !== lotId) : [...prev, lotId]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    if (soldeChanged && !formData.solde_reason.trim()) {
      setError('Indiquez un motif pour toute modification manuelle du solde.');
      setLoading(false);
      return;
    }

    const { error: dbError } = await supabase
      .from('coproprietaires')
      .update({
        nom: formData.nom.trim() || null,
        prenom: formData.prenom.trim() || null,
        raison_sociale: isSci ? formData.raison_sociale.trim() || null : null,
        email: formData.email.trim().toLowerCase(),
        telephone: formData.telephone.trim() || null,
        adresse: formData.adresse.trim() || null,
        code_postal: formData.code_postal.trim() || null,
        ville: formData.ville.trim() || null,
      })
      .eq('id', coproprietaire.id);

    if (dbError) { setError(dbError.message); setLoading(false); return; }

    if (soldeChanged) {
      const { error: balanceError } = await setCoproprietaireBalanceManually(supabase, {
        coproprietaireId: coproprietaire.id,
        newBalance: nextSolde,
        reason: formData.solde_reason,
        label: 'Ajustement manuel du solde',
        sourceType: 'manual_adjustment',
        metadata: { previousBalance: coproprietaire.solde },
      });

      if (balanceError) {
        setError(balanceError.message);
        setLoading(false);
        return;
      }
    }

    // Désassigner les anciens lots, réassigner les nouveaux
    const { error: unassignError } = await supabase.from('lots').update({ coproprietaire_id: null }).eq('coproprietaire_id', coproprietaire.id);
    const { error: assignError } = !unassignError && selectedLotIds.length
      ? await supabase.from('lots').update({ coproprietaire_id: coproprietaire.id }).in('id', selectedLotIds)
      : { error: null };
    if (unassignError || assignError) {
      setError('La fiche est enregistrée, mais les lots n’ont pas pu être mis à jour. Réessayez.');
      setLoading(false);
      await revalidateCoproFinance(coproprieteId);
      router.refresh();
      return;
    }

    await revalidateCoproFinance(coproprieteId);

    const nextNom = [formData.prenom.trim(), formData.nom.trim()].filter(Boolean).join(' ') || formData.raison_sociale.trim() || formData.email.trim().toLowerCase();
    void logCurrentUserEvent({
      eventType: 'coproprietaire_updated',
      label: `Copropriétaire modifié — ${nextNom}`,
      coproprieteId: coproprieteId,
      metadata: {
        coproId: coproprieteId,
        coproprietaireId: coproprietaire.id,
        before: {
          nom: coproprietaire.nom,
          prenom: coproprietaire.prenom,
          raison_sociale: coproprietaire.raison_sociale,
          email: coproprietaire.email,
          telephone: coproprietaire.telephone,
          adresse: coproprietaire.adresse,
          code_postal: coproprietaire.code_postal,
          ville: coproprietaire.ville,
          solde: coproprietaire.solde,
          lotIds: assignedLotIds,
        },
        after: {
          nom: formData.nom.trim() || null,
          prenom: formData.prenom.trim() || null,
          raison_sociale: isSci ? formData.raison_sociale.trim() || null : null,
          email: formData.email.trim().toLowerCase(),
          telephone: formData.telephone.trim() || null,
          adresse: formData.adresse.trim() || null,
          code_postal: formData.code_postal.trim() || null,
          ville: formData.ville.trim() || null,
          solde: nextSolde,
          lotIds: selectedLotIds,
        },
      },
    }).catch(() => undefined);

    const nextCoproprietaire: CoproprietaireListItem = {
      id: coproprietaire.id,
      nom: formData.nom.trim() || null,
      prenom: formData.prenom.trim() || null,
      raison_sociale: isSci ? formData.raison_sociale.trim() || null : null,
      email: formData.email.trim().toLowerCase(),
      telephone: formData.telephone.trim() || null,
      adresse: formData.adresse.trim() || null,
      code_postal: formData.code_postal.trim() || null,
      ville: formData.ville.trim() || null,
      solde: nextSolde,
      user_id: coproprietaire.user_id ?? null,
    };

    setLoading(false);
    setIsOpen(false);
    toast.success('Copropriétaire modifié.');
    if (onSaved) {
      onSaved(nextCoproprietaire, selectedLotIds);
    } else {
      router.refresh();
    }
  };

  return (
    <>
      <button
        onClick={() => {
          setError('');
          setIsSci(!!coproprietaire.raison_sociale);
          setSelectedLotIds(assignedLotIds);
          setFormData({
            nom: coproprietaire.nom ?? '',
            prenom: coproprietaire.prenom ?? '',
            raison_sociale: coproprietaire.raison_sociale ?? '',
            email: coproprietaire.email,
            telephone: coproprietaire.telephone ?? '',
            adresse: coproprietaire.adresse ?? '',
            code_postal: coproprietaire.code_postal ?? '',
            ville: coproprietaire.ville ?? '',
            ...initialSoldeFields(),
            solde_reason: '',
          });
          setIsOpen(true);
        }}
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
        title="Modifier"
        aria-label={`Modifier ${coproprietaire.raison_sociale || `${coproprietaire.prenom ?? ''} ${coproprietaire.nom ?? ''}`.trim()}`}
      >
        <Pencil size={16} />
      </button>

      <Modal isOpen={isOpen} onClose={() => setIsOpen(false)} title="Modifier le copropriétaire" size="lg">
        <form onSubmit={handleSubmit} className="space-y-3">
          {lots.length > 0 && (
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1.5">
                Lots associés <span className="text-gray-400 font-normal">(optionnel)</span>
              </label>
              <div className="grid grid-cols-2 gap-1.5 max-h-24 overflow-y-auto border border-gray-200 rounded-lg p-1.5">
                {lots.map((lot) => {
                  const takenByOther = lot.coproprietaire_id && lot.coproprietaire_id !== coproprietaire.id;
                  return (
                    <label
                      key={lot.id}
                      className={`flex items-center gap-2 px-2 py-1 rounded-lg text-sm ${
                        takenByOther ? 'opacity-40 cursor-not-allowed' : 'hover:bg-gray-50 cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedLotIds.includes(lot.id)}
                        onChange={() => !takenByOther && toggleLot(lot.id)}
                        disabled={!!takenByOther}
                        className="rounded text-blue-600"
                      />
                      <span className="text-gray-700">Lot {lot.numero}{takenByOther ? ' · attribué' : ''}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
          <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
            <input type="checkbox" checked={isSci} onChange={(e) => setIsSci(e.target.checked)} className="rounded text-blue-600" />
            Personne morale / SCI
          </label>
          {isSci ? (
            <>
              <Input label="Raison sociale" name="raison_sociale" value={formData.raison_sociale} onChange={handleChange} required />
              <div className="grid grid-cols-2 gap-3">
                <Input label="Prénom du représentant" name="prenom" value={formData.prenom} onChange={handleChange} placeholder="Jean" />
                <Input label="Nom du représentant" name="nom" value={formData.nom} onChange={handleChange} placeholder="Dupont" />
              </div>
            </>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <Input label="Prénom" name="prenom" value={formData.prenom} onChange={handleChange} required />
              <Input label="Nom" name="nom" value={formData.nom} onChange={handleChange} required />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Input label="Email" name="email" type="email" value={formData.email} onChange={handleChange} required />
            <Input label="Téléphone" name="telephone" type="tel" value={formData.telephone} onChange={handleChange} />
          </div>
          <Input label="Adresse" name="adresse" value={formData.adresse} onChange={handleChange} placeholder="12 rue de la Paix" />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Code postal" name="code_postal" value={formData.code_postal} onChange={handleChange} placeholder="75001" />
            <Input label="Ville" name="ville" value={formData.ville} onChange={handleChange} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input label="Solde (€)" name="soldeMontant" type="number" min="0" step="0.01" value={formData.soldeMontant} onChange={handleChange} />
            <Select label="Sens du solde" name="soldeSens" value={formData.soldeSens} onChange={handleChange} options={SENS_OPTIONS} />
          </div>
          {soldeChanged && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 space-y-3">
              <p className="text-sm font-semibold text-slate-900">Justifier la modification du solde</p>
              <p className="text-xs text-slate-600">
                Nouveau solde : {libelleSolde(nextSolde)}. Toute modification manuelle du solde est conservée dans l&apos;historique financier du copropriétaire et datée automatiquement du jour.
              </p>
              <Textarea label="Motif" name="solde_reason" value={formData.solde_reason} onChange={handleChange} required placeholder="Ex. correction suite au relevé bancaire, régularisation manuelle, reprise de l’ancien syndic…" />
            </div>
          )}

          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex gap-3 pt-1">
            <Button type="submit" loading={loading}>Enregistrer</Button>
            <Button type="button" variant="secondary" onClick={() => setIsOpen(false)}>Annuler</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

// ============================================================
// Supprimer un copropriétaire
// ============================================================
export function CoproprietaireDelete({
  id,
  coproprieteId,
  nom,
  solde = 0,
  assignedLotIds = [],
  onDeleted,
}: {
  id: string;
  coproprieteId?: string | null;
  nom: string;
  solde?: number;
  assignedLotIds?: string[];
  onDeleted?: (id: string, freedLotIds: string[]) => void;
}) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const soldeNonNul = sensDuSolde(solde) !== 'solde';

  const handleDelete = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/coproprietaires/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as { error?: string };
        setError(data.error ?? 'La suppression a échoué.');
        return;
      }
    } catch {
      setError('Erreur réseau. La suppression n’a pas été confirmée, actualisez la page.');
      return;
    } finally {
      setLoading(false);
    }
    void logCurrentUserEvent({
      eventType: 'coproprietaire_deleted',
      label: `Copropriétaire supprimé — ${nom}`,
      coproprieteId: coproprieteId ?? null,
      metadata: {
        coproprietaireId: id,
        freedLotIds: assignedLotIds,
      },
      severity: 'warning',
    }).catch(() => undefined);
    setIsOpen(false);
    toast.success('Copropriétaire supprimé.');
    if (onDeleted) {
      onDeleted(id, assignedLotIds);
    } else {
      router.refresh();
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => { setError(''); setIsOpen(true); }}
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
        title="Supprimer"
        aria-label={`Supprimer ${nom}`}
      >
        <Trash2 size={16} />
      </button>

      <Modal isOpen={isOpen} onClose={() => setIsOpen(false)} title="Supprimer le copropriétaire">
        <p className="text-gray-700 mb-1">Supprimer <strong>{nom}</strong> ?</p>
        {soldeNonNul ? (
          <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-5">
            Suppression impossible : le solde n&apos;est pas nul ({libelleSolde(solde)}). Enregistrez le paiement, le remboursement ou un ajustement motivé avant de supprimer la fiche.
          </p>
        ) : (
          <p className="text-sm text-gray-500 mb-5">Ses lots seront libérés et son historique de solde effacé. Cette action est irréversible.</p>
        )}
        {error && <p role="alert" className="text-sm text-red-600 mb-4">{error}</p>}
        <div className="flex gap-3">
          <Button variant="danger" loading={loading} onClick={handleDelete} disabled={soldeNonNul}>Supprimer</Button>
          <Button variant="secondary" onClick={() => setIsOpen(false)}>Annuler</Button>
        </div>
      </Modal>
    </>
  );
}
