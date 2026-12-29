// ============================================================
// Composant client : actions structurelles sur la fiche utilisateur
// (modifier, rôle admin, changer rôle syndic/membre, supprimer)
// ============================================================
'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Trash2, UserCog, Pencil, Loader2 } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import { AdminConfirmDialog, AdminDialogNotice, AdminPromptDialog } from './AdminActionDialog';

interface Props {
  userId: string;
  userEmail: string;
  fullName?: string;
  isAdmin: boolean;
  userRole: 'syndic' | 'membre' | 'admin';
  contact?: {
    nom: string | null;
    prenom: string | null;
    raison_sociale: string | null;
    telephone: string | null;
    adresse: string | null;
    complement_adresse: string | null;
    code_postal: string | null;
    ville: string | null;
  } | null;
  /** Copropriétés gérées ; `null` si elles n'ont pas pu être chargées. */
  managedCopros: Array<{ id: string; nom: string; hasSubscription: boolean }> | null;
}

type ConfirmAction = 'delete' | 'toggle_role';

async function getErrorMessage(response: Response, fallback = 'Une erreur est survenue.'): Promise<string> {
  try {
    const data = await response.json() as { error?: string };
    return data.error ?? fallback;
  } catch {
    return fallback;
  }
}

const contactLabels = {
  prenom: 'Prénom',
  nom: 'Nom',
  telephone: 'Téléphone',
  adresse: 'Adresse',
  complement_adresse: "Complément d’adresse",
  code_postal: 'Code postal',
  ville: 'Ville',
} as const;
type ContactField = keyof typeof contactLabels;

export default function AdminUserActionsDetail({ userId, userEmail, fullName, isAdmin, userRole, contact, managedCopros }: Props) {
  const router = useRouter();
  const subscribed = managedCopros?.filter((copro) => copro.hasSubscription) ?? [];
  const names = (copros: Array<{ nom: string }>) => copros.map((copro) => copro.nom).join(', ');
  const [error, setError] = useState('');
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [pendingAction, setPendingAction] = useState<ConfirmAction | 'edit' | null>(null);
  const [role, setRole] = useState(userRole);

  const [editOpen, setEditOpen] = useState(false);
  const [editEmail, setEditEmail] = useState(userEmail);
  const [editFullName, setEditFullName] = useState(fullName ?? '');
  const initialContact = Object.fromEntries(
    (Object.keys(contactLabels) as ContactField[]).map((field) => [field, contact?.[field] ?? '']),
  ) as Record<ContactField, string>;
  const [editContact, setEditContact] = useState(initialContact);
  const [deleteInput, setDeleteInput] = useState('');

  const openEdit = () => {
    setError('');
    setEditEmail(userEmail);
    setEditFullName(fullName ?? '');
    setEditContact(initialContact);
    setEditOpen(true);
  };

  const handleEditSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setPendingAction('edit');

    const body: Record<string, unknown> = { userId };
    if (editEmail.trim() && editEmail.trim().toLowerCase() !== userEmail.toLowerCase()) {
      body.email = editEmail.trim().toLowerCase();
    }
    if (editFullName !== (fullName ?? '')) body.fullName = editFullName;
    for (const field of Object.keys(contactLabels) as ContactField[]) {
      if (editContact[field] !== initialContact[field]) body[field] = editContact[field];
    }
    if (editFullName === (fullName ?? '') && !contact?.raison_sociale && (body.nom !== undefined || body.prenom !== undefined)) {
      body.fullName = `${editContact.prenom.trim()} ${editContact.nom.trim()}`.trim();
    }

    if (Object.keys(body).length === 1) {
      setPendingAction(null);
      setEditOpen(false);
      return;
    }

    let response: Response;
    try {
      response = await fetch('/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      setPendingAction(null);
      setError('Erreur réseau : vérifiez si les modifications ont été enregistrées avant de réessayer.');
      return;
    }

    setPendingAction(null);
    if (response.ok) {
      setEditOpen(false);
      router.refresh();
      return;
    }
    setError(`Erreur : ${await getErrorMessage(response)}`);
  };

  const executeConfirmedAction = async () => {
    if (!confirmAction) return;

    const action = confirmAction;
    setError('');
    setPendingAction(action);
    setConfirmAction(null);

    let response: Response;
    try {
      if (action === 'delete') {
        response = await fetch(`/api/admin/users?userId=${userId}`, { method: 'DELETE' });
      } else {
        response = await fetch('/api/admin/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'toggle_role', userId }),
        });
      }
    } catch {
      setPendingAction(null);
      setError('Erreur réseau : rechargez la page pour vérifier si l’action a été effectuée.');
      return;
    }

    setPendingAction(null);
    if (response.ok) {
      if (action === 'delete') {
        const data = await response.json().catch(() => ({})) as { erasureComplete?: boolean };
        router.push(data.erasureComplete === false ? '/admin/utilisateurs?notice=erasure_incomplete' : '/admin/utilisateurs');
        return;
      }
      if (action === 'toggle_role') {
        const data = await response.json() as { newRole?: string };
        setRole(data.newRole === 'membre' ? 'membre' : 'syndic');
      }
      router.refresh();
      return;
    }
    setError(`Erreur : ${await getErrorMessage(response)}`);
  };

  const btnCls = 'inline-flex items-center rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:border-red-300 disabled:opacity-50 transition-colors';

  return (
    <>
      <Modal isOpen={editOpen} onClose={() => setEditOpen(false)} title="Modifier l'utilisateur" size="md">
        <form onSubmit={handleEditSubmit} className="space-y-3">
          <AdminDialogNotice message={error} />
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700">Email</label>
            <input
              type="email"
              value={editEmail}
              onChange={(e) => setEditEmail(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          {editEmail.trim().toLowerCase() !== userEmail.toLowerCase() && (
            <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              L’identifiant de connexion change immédiatement, sans vérification. Stripe conserve l’ancienne adresse,
              et les tickets et e-mails passés n’apparaîtront plus sur cette fiche.
            </p>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700">Nom complet</label>
            <input
              type="text"
              value={editFullName}
              onChange={(e) => setEditFullName(e.target.value)}
              placeholder="Nom complet"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          {contact ? (
            <>
              <p className="text-xs text-gray-500">Les champs modifiés seront synchronisés sur toutes les fiches liées à ce compte.</p>
              {(Object.keys(contactLabels) as ContactField[]).map((field) => (
                <div key={field}>
                  <label htmlFor={`contact-${field}`} className="mb-1 block text-xs font-medium text-gray-700">{contactLabels[field]}</label>
                  <input
                    id={`contact-${field}`}
                    type={field === 'telephone' ? 'tel' : 'text'}
                    value={editContact[field]}
                    onChange={(e) => setEditContact((current) => ({ ...current, [field]: e.target.value }))}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              ))}
            </>
          ) : <p className="text-xs text-gray-500">Aucune fiche copropriétaire liée : les coordonnées ne peuvent pas être modifiées ici.</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditOpen(false)}
              className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={pendingAction === 'edit'}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {pendingAction === 'edit' && <Loader2 size={12} className="animate-spin" />}
              {pendingAction === 'edit' ? 'Enregistrement…' : 'Enregistrer'}
            </button>
          </div>
        </form>
      </Modal>

      <AdminConfirmDialog
        isOpen={confirmAction === 'toggle_role'}
        onClose={() => setConfirmAction(null)}
        title={role === 'membre' ? 'Passer en Syndic' : 'Passer en Membre'}
        description={<p>Changer le rôle de <strong>{userEmail}</strong> : {role === 'membre' ? 'Membre → Syndic' : 'Syndic → Membre'} ?</p>}
        confirmLabel={role === 'membre' ? 'Passer Syndic' : 'Passer Membre'}
        tone="primary"
        onConfirm={executeConfirmedAction}
        isLoading={pendingAction === 'toggle_role'}
      />

      <AdminPromptDialog
        isOpen={confirmAction === 'delete'}
        onClose={() => { setConfirmAction(null); setDeleteInput(''); }}
        title="Supprimer le compte"
        description={(
          <div className="space-y-2">
            <p>Supprimer définitivement <strong>{userEmail}</strong> ? Cette action est <strong>irréversible</strong>.</p>
            {subscribed.length > 0 && (
              <p className="font-semibold text-red-700">Abonnement Stripe résilié immédiatement : {names(subscribed)}.</p>
            )}
            {!!managedCopros?.length && (
              <p>
                Sans syndic : {names(managedCopros)}. Les copropriétaires seront prévenus par e-mail et, faute de nouveau
                syndic, la copropriété et ses données seront supprimées au bout d’environ 90 jours.
              </p>
            )}
          </div>
        )}
        label='Tapez “SUPPRIMER” pour confirmer'
        value={deleteInput}
        onChange={(v) => setDeleteInput(v)}
        onConfirm={executeConfirmedAction}
        confirmLabel="Supprimer définitivement"
        placeholder="SUPPRIMER"
        inputType="text"
        requiredValue="SUPPRIMER"
        isLoading={pendingAction === 'delete'}
        tone="danger"
      />

      {!editOpen && <AdminDialogNotice message={error} />}

      <div className="flex flex-wrap gap-1.5">
        <button onClick={openEdit} disabled={!!pendingAction} className={btnCls}>
          <Pencil size={12} className="mr-1.5" />
          Modifier
        </button>

        {!isAdmin && (
          <button onClick={() => setConfirmAction('toggle_role')} disabled={!!pendingAction} className={btnCls}>
            <UserCog size={12} className="mr-1.5" />
            {role === 'membre' ? 'Passer Syndic' : 'Passer Membre'}
          </button>
        )}

      </div>

      <div className="mt-2 pt-2 border-t border-red-200/60">
        <button onClick={() => setConfirmAction('delete')} disabled={!!pendingAction || !managedCopros} className={btnCls}>
          {pendingAction === 'delete'
            ? <Loader2 size={12} className="mr-1.5 animate-spin" />
            : <Trash2 size={12} className="mr-1.5" />
          }
          Supprimer le compte
        </button>
        {!managedCopros && <p className="mt-1 text-[11px] text-red-600">Copropriétés non chargées : rechargez avant de supprimer.</p>}
      </div>
    </>
  );
}
