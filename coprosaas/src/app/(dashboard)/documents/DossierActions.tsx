// ============================================================
// Client Component : Gestion des dossiers & sous-dossiers
// - DossierActions (default) : bouton "Nouveau dossier" (racine)
// - SubDossierActions        : bouton "Nouveau sous-dossier"
// - FolderMenu               : renommer / supprimer (dossiers non permanents)
// ============================================================
'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/lazy-client';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import Input from '@/components/ui/Input';
import { FolderPlus, Trash2, Pencil, Plus, AlertTriangle } from 'lucide-react';

function replaceCurrentRoute(router: ReturnType<typeof useRouter>) {
  if (typeof window === 'undefined') return;
  router.replace(`${window.location.pathname}${window.location.search}`);
}

// ─────────────────────────────────────────────
// Bouton "Nouveau dossier" (niveau racine)
// ─────────────────────────────────────────────
export default function DossierActions() {
  const router = useRouter();
  const supabase = createClient();

  const [isOpen, setIsOpen] = useState(false);
  const [nom, setNom] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleClose = () => { setIsOpen(false); setNom(''); setError(''); setLoading(false); };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setError('Session expirée. Reconnectez-vous.'); setLoading(false); return; }

    const { error: dbError } = await supabase.from('document_dossiers').insert({
      nom: nom.trim(),
      is_default: false,
      syndic_id: user.id,
    });

    if (dbError) { setError('Erreur : ' + dbError.message); setLoading(false); return; }
    handleClose();
    replaceCurrentRoute(router);
  };

  return (
    <>
      <Button onClick={() => setIsOpen(true)} variant="secondary" size="sm">
        <FolderPlus size={15} /> Nouveau dossier
      </Button>
      <Modal isOpen={isOpen} onClose={handleClose} title="Nouveau dossier">
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="Nom du dossier"
            name="nom"
            value={nom}
            onChange={(e) => setNom(e.target.value)}
            placeholder={`Contrats prestataires, Travaux ${new Date().getFullYear()}…`}
            required
          />
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex gap-3 pt-1">
            <Button type="submit" loading={loading}>Créer</Button>
            <Button type="button" variant="secondary" onClick={handleClose}>Annuler</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

// ─────────────────────────────────────────────
// Bouton "Nouveau sous-dossier"
// ─────────────────────────────────────────────
export function SubDossierActions({ parentId }: { parentId: string }) {
  const router = useRouter();
  const supabase = createClient();
  const [isOpen, setIsOpen] = useState(false);
  const [nom, setNom] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleClose = () => { setIsOpen(false); setNom(''); setError(''); setLoading(false); };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setError('Session expirée. Reconnectez-vous.'); setLoading(false); return; }
    const { error: dbError } = await supabase.from('document_dossiers').insert({
      nom: nom.trim(),
      is_default: false,
      syndic_id: user.id,
      parent_id: parentId,
    });
    if (dbError) { setError('Erreur : ' + dbError.message); setLoading(false); return; }
    handleClose();
    replaceCurrentRoute(router);
  };

  return (
    <>
      <Button onClick={() => setIsOpen(true)} variant="secondary" size="sm">
        <Plus size={15} /> Nouveau sous-dossier
      </Button>
      <Modal isOpen={isOpen} onClose={handleClose} title="Nouveau sous-dossier">
        <form onSubmit={handleCreate} className="space-y-4">
          <Input
            label="Nom du sous-dossier"
            name="nom"
            value={nom}
            onChange={(e) => setNom(e.target.value)}
            placeholder={`Ex : ${new Date().getFullYear()}, Électricité, Travaux…`}
            required
          />
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex gap-3 pt-1">
            <Button type="submit" loading={loading}>Créer</Button>
            <Button type="button" variant="secondary" onClick={handleClose}>Annuler</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

// ─────────────────────────────────────────────
// Menu unifié — dossier non permanent
// Renommer + Supprimer en un seul endroit
// ─────────────────────────────────────────────
interface FolderMenuProps {
  dossier: { id: string; nom: string; parent_id?: string | null };
  coproId: string;
  hasDocuments?: boolean;
  hasSubs?: boolean;
}

export function FolderMenu({ dossier, coproId, hasDocuments, hasSubs }: FolderMenuProps) {
  const router   = useRouter();
  const supabase = createClient();

  const [action,       setAction]       = useState<'rename' | 'delete' | null>(null);
  const [nom,          setNom]          = useState(dossier.nom);
  const [loading,      setLoading]      = useState(false);
  const [error,        setError]        = useState('');

  const open  = (a: typeof action) => { setAction(a); setError(''); };
  const close = () => { setAction(null); setError(''); setLoading(false); setNom(dossier.nom); };

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nom.trim()) return;
    setLoading(true);
    const { error: err } = await supabase.from('document_dossiers').update({ nom: nom.trim() }).eq('id', dossier.id);
    if (err) { setError(err.message); setLoading(false); return; }
    close(); replaceCurrentRoute(router);
  };

  const handleDelete = async () => {
    setLoading(true);
    setError('');
    const res = await fetch(`/api/documents/dossiers/${dossier.id}?coproId=${encodeURIComponent(coproId)}`, { method: 'DELETE' })
      .catch(() => null);
    if (!res?.ok) {
      const json = await res?.json().catch(() => null) as { error?: string } | null | undefined;
      setError(json?.error ?? 'Suppression impossible. Réessayez.');
      setLoading(false);
      return;
    }
    close(); replaceCurrentRoute(router);
  };

  const hasContent = hasDocuments || hasSubs;
  const isSubFolder = Boolean(dossier.parent_id);
  const btnCls = 'inline-flex h-9 w-9 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 transition-colors';

  return (
    <>
      <div className="flex items-center gap-0.5">
        <button type="button" onClick={() => open('rename')} className={`${btnCls} hover:text-blue-600`} title="Renommer" aria-label="Renommer">
          <Pencil size={15} />
        </button>
        <button type="button" onClick={() => open('delete')} className={`${btnCls} hover:text-red-600`} title="Supprimer" aria-label="Supprimer">
          <Trash2 size={15} />
        </button>
      </div>

      {/* Modal Renommer */}
      <Modal isOpen={action === 'rename'} onClose={close} title="Renommer le dossier">
        <form onSubmit={handleRename} className="space-y-4">
          <Input label="Nom" value={nom} onChange={(e) => setNom(e.target.value)} required autoFocus />
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex gap-3 pt-1">
            <Button type="submit" loading={loading}>Enregistrer</Button>
            <Button type="button" variant="secondary" onClick={close}>Annuler</Button>
          </div>
        </form>
      </Modal>

      {/* Modal Supprimer */}
      <Modal isOpen={action === 'delete'} onClose={close} title="Supprimer le dossier">
        <div className="space-y-4">
          {hasContent && isSubFolder && (
            <div className="flex gap-3 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700">
              <AlertTriangle size={18} className="shrink-0 mt-0.5" />
              <p className="text-sm">Ce dossier contient des fichiers ou sous-dossiers qui seront <strong>définitivement supprimés</strong>.</p>
            </div>
          )}
          {!isSubFolder && (
            <p className="text-sm text-gray-600">Les documents qu&apos;il contient seront conservés et replacés à la racine. Ses sous-dossiers seront supprimés.</p>
          )}
          <p className="text-sm text-gray-700">Supprimer <strong>&ldquo;{dossier.nom}&rdquo;</strong> ?</p>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex gap-3 pt-1">
            <Button onClick={handleDelete} loading={loading} className="bg-red-600 hover:bg-red-700 text-white border-red-600">Supprimer</Button>
            <Button type="button" variant="secondary" onClick={close}>Annuler</Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
