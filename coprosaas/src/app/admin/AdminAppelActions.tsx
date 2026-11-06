'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Modal from '@/components/ui/Modal';
import { parseBudgetPostesFromDescription } from '@/lib/utils';
import { AdminConfirmDialog, AdminDialogNotice } from './AdminActionDialog';

type Poste = {
  libelle: string;
  categorie: string | null;
  montant: string;
  repartition_type: 'generale' | 'groupe';
  repartition_cible: string;
};
type Appel = {
  id: string;
  titre: string;
  statut: string;
  date_echeance: string;
  description: string | null;
  montant_total: number;
  montant_fonds_travaux: number | null;
};

function initialPostes(appel: Appel): Poste[] {
  const parsed = parseBudgetPostesFromDescription(appel.description);
  const workAmount = appel.montant_fonds_travaux ?? 0;
  if (parsed.length === 0 && appel.montant_total > workAmount) {
    parsed.push({ libelle: 'Budget', categorie: 'autre', montant: appel.montant_total - workAmount, repartition_type: 'generale', repartition_cible: null });
  }
  if (workAmount > 0 && !parsed.some((p) => p.categorie === 'fonds_travaux_alur' || /fonds\s+de\s+travaux/i.test(p.libelle))) {
    parsed.push({ libelle: 'Fonds de travaux (ALUR)', categorie: 'fonds_travaux_alur', montant: workAmount, repartition_type: 'generale', repartition_cible: null });
  }
  if (parsed.length === 0 && appel.montant_total > 0) {
    parsed.push({ libelle: 'Budget', categorie: 'autre', montant: appel.montant_total, repartition_type: 'generale', repartition_cible: null });
  }
  return parsed.map((p) => ({
    libelle: p.libelle,
    categorie: p.categorie ?? null,
    montant: String(p.montant),
    repartition_type: p.repartition_type === 'groupe' ? 'groupe' : 'generale',
    repartition_cible: p.repartition_cible ?? '',
  }));
}

export default function AdminAppelActions({ appel }: { appel: Appel }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<'edit' | 'cancel' | 'delete' | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [titre, setTitre] = useState(appel.titre);
  const [date, setDate] = useState(appel.date_echeance?.slice(0, 10) ?? '');
  const [editBudget, setEditBudget] = useState(false);
  const [postes, setPostes] = useState<Poste[]>(() => initialPostes(appel));

  const open = (next: 'edit' | 'cancel' | 'delete') => {
    setError('');
    setWarning('');
    setTitre(appel.titre);
    setDate(appel.date_echeance?.slice(0, 10) ?? '');
    setEditBudget(false);
    setPostes(initialPostes(appel));
    setDialog(next);
  };
  const execute = async () => {
    if (!dialog) return;
    setPending(true);
    setError('');
    const body: Record<string, unknown> = { action: dialog };
    if (dialog === 'edit') {
      body.titre = titre;
      body.dateEcheance = date;
      if (editBudget) body.postes = postes.map((poste) => ({ ...poste, montant: Number(poste.montant.replace(',', '.')) }));
    }
    try {
      const response = await fetch(`/api/admin/appels-de-fonds/${appel.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await response.json() as { error?: string; warning?: string };
      if (!response.ok) {
        setError(result.error ?? 'Opération impossible.');
        return;
      }
      setDialog(null);
      setWarning(result.warning ?? '');
      router.refresh();
    } catch {
      setError('Erreur réseau. Vérifiez le statut de l’appel avant de réessayer.');
    } finally {
      setPending(false);
    }
  };
  const updatePoste = (index: number, patch: Partial<Poste>) =>
    setPostes((current) => current.map((poste, i) => i === index ? { ...poste, ...patch } : poste));
  const inputClass = 'w-full rounded border border-gray-300 px-2 py-1.5 text-sm';
  const canEdit = ['brouillon', 'publie', 'confirme'].includes(appel.statut);
  return (
    <>
      {warning && <p className="mb-1 text-xs text-amber-700">{warning}</p>}
      <div className="flex flex-wrap gap-2 text-xs">
        {canEdit && <button className="text-blue-700 hover:underline" onClick={() => open('edit')}>Modifier</button>}
        {['publie', 'confirme'].includes(appel.statut) && <button className="text-amber-700 hover:underline" onClick={() => open('cancel')}>Annuler</button>}
        {['brouillon', 'publie', 'confirme', 'annulee'].includes(appel.statut) && <button className="text-red-700 hover:underline" onClick={() => open('delete')}>Supprimer</button>}
      </div>
      <Modal isOpen={dialog === 'edit'} onClose={() => { if (!pending) setDialog(null); }} title="Modifier l’appel de fonds" size="md">
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void execute(); }}>
          <AdminDialogNotice message={error} />
          <label className="block text-xs font-medium">Titre<input className={inputClass} value={titre} onChange={(e) => setTitre(e.target.value)} required maxLength={200} /></label>
          <label className="block text-xs font-medium">Date d’échéance<input className={inputClass} type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
          <p className="text-xs text-gray-600">Les avis déjà envoyés et les documents archivés ne sont pas modifiés ni renvoyés automatiquement. Les rappels déjà envoyés ne sont pas reprogrammés.</p>
          {appel.statut === 'brouillon' && (
            <>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={editBudget} onChange={(e) => setEditBudget(e.target.checked)} /> Modifier le budget et sa répartition</label>
              {editBudget && (
                <div className="space-y-3">
                  <p className="text-xs text-gray-600">Le total sera recalculé. La répartition sera générée à l’émission ; les éventuelles lignes du brouillon seront supprimées.</p>
                  {postes.map((poste, index) => (
                    <fieldset key={index} className="space-y-2 rounded border border-gray-200 p-3">
                      <legend className="text-xs font-semibold">Poste {index + 1}</legend>
                      <label className="block text-xs">Libellé<input className={inputClass} value={poste.libelle} onChange={(e) => updatePoste(index, { libelle: e.target.value })} required /></label>
                      <label className="block text-xs">Montant (€)<input className={inputClass} type="number" min="0.01" step="0.01" value={poste.montant} onChange={(e) => updatePoste(index, { montant: e.target.value })} required /></label>
                      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={poste.categorie === 'fonds_travaux_alur'} onChange={(e) => updatePoste(index, { categorie: e.target.checked ? 'fonds_travaux_alur' : 'autre' })} /> Fonds de travaux</label>
                      <label className="block text-xs">Répartition
                        <select className={inputClass} value={poste.repartition_type} onChange={(e) => updatePoste(index, { repartition_type: e.target.value === 'groupe' ? 'groupe' : 'generale' })}>
                          <option value="generale">Générale</option><option value="groupe">Groupe</option>
                        </select>
                      </label>
                      {poste.repartition_type === 'groupe' && <label className="block text-xs">Nom exact du groupe<input className={inputClass} value={poste.repartition_cible} onChange={(e) => updatePoste(index, { repartition_cible: e.target.value })} required /></label>}
                      <button type="button" className="text-xs text-red-700" onClick={() => setPostes((current) => current.filter((_, i) => i !== index))}>Retirer ce poste</button>
                    </fieldset>
                  ))}
                  <button type="button" className="text-xs text-blue-700" onClick={() => setPostes((current) => [...current, { libelle: '', categorie: 'autre', montant: '', repartition_type: 'generale', repartition_cible: '' }])}>Ajouter un poste</button>
                </div>
              )}
            </>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" disabled={pending} onClick={() => setDialog(null)} className="rounded border px-3 py-1.5 text-sm">Fermer</button>
            <button disabled={pending} className="rounded bg-blue-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">{pending ? 'Enregistrement…' : 'Enregistrer'}</button>
          </div>
        </form>
      </Modal>
      <AdminConfirmDialog isOpen={dialog === 'cancel'} onClose={() => setDialog(null)} title="Annuler l’appel de fonds"
        description={<><p>Annuler « {appel.titre} » ? Les dettes impayées d’un appel publié seront retirées des soldes. Les paiements et l’historique sont conservés. Si une suppression est prévue, régularisez les paiements avant l’annulation.</p><AdminDialogNotice message={error} /></>}
        confirmLabel="Confirmer l’annulation" tone="danger" isLoading={pending} onConfirm={() => void execute()} />
      <AdminConfirmDialog isOpen={dialog === 'delete'} onClose={() => setDialog(null)} title="Supprimer définitivement l’appel"
        description={<><p>Supprimer « {appel.titre} » et ses lignes ? Cette action est irréversible. Les paiements présents bloquent la suppression ; les écritures et les avis archivés restent conservés.</p><AdminDialogNotice message={error} /></>}
        confirmLabel="Supprimer définitivement" tone="danger" isLoading={pending} onConfirm={() => void execute()} />
    </>
  );
}
