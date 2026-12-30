'use client';

// Sélection multiple dans les listes admin rendues côté serveur. Seules des actions sans risque
// (renvoi d'e-mails) sont proposées en groupe : suppression et suspension restent unitaires.
import { createContext, useContext, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AdminConfirmDialog } from './AdminActionDialog';

type BulkResponse = {
  error?: string;
  retried?: number;
  acknowledged?: number;
  sent?: number;
  skipped?: number;
  failures?: Array<{ email: string; error: string }>;
};

const BULK_ACTIONS = {
  'retry-emails': {
    endpoint: '/api/admin/emails',
    body: (ids: string[]) => ({ action: 'retry_many', deliveryIds: ids }),
    button: 'Relancer la sélection',
    confirm: (count: number) => `Replanifier ${count} e-mail(s) en échec au prochain passage des crons ?`,
    summary: (data: BulkResponse) => `${data.retried ?? 0} replanifié(s)${data.skipped ? ` · ${data.skipped} ignoré(s)` : ''}`,
  },
  'ack-emails': {
    endpoint: '/api/admin/emails',
    body: (ids: string[]) => ({ action: 'acknowledge_many', deliveryIds: ids }),
    button: 'Marquer comme traités',
    confirm: (count: number) => `Marquer ${count} incident(s) comme traités ? Ils quitteront le compteur « À traiter » et ne seront plus relancés.`,
    summary: (data: BulkResponse) => `${data.acknowledged ?? 0} traité(s)${data.skipped ? ` · ${data.skipped} ignoré(s)` : ''}`,
  },
  'resend-confirmation': {
    endpoint: '/api/admin/users',
    body: (ids: string[]) => ({ action: 'bulk_resend_confirmation', userIds: ids }),
    button: 'Renvoyer la confirmation',
    confirm: (count: number) => `Envoyer un e-mail de confirmation à ${count} compte(s) non vérifié(s) ?`,
    summary: (data: BulkResponse) => {
      const failures = data.failures?.length
        ? ` · ${data.failures.length} échec(s) : ${data.failures.map((failure) => `${failure.email} (${failure.error})`).join(', ')}`
        : '';
      return `${data.sent ?? 0} envoyé(s)${data.skipped ? ` · ${data.skipped} ignoré(s)` : ''}${failures}`;
    },
  },
};

type Selection = { selected: ReadonlySet<string>; setSelected: (next: ReadonlySet<string>) => void };

const SelectionContext = createContext<Selection | null>(null);

function useSelection() {
  const context = useContext(SelectionContext);
  if (!context) throw new Error('BulkSelectionProvider manquant');
  return context;
}

/** Donner une `key` dépendant des filtres et de la page pour repartir d'une sélection vide. */
export function BulkSelectionProvider({ children }: { children: React.ReactNode }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  return <SelectionContext.Provider value={{ selected, setSelected }}>{children}</SelectionContext.Provider>;
}

export function BulkCheckbox({ id, label }: { id: string; label: string }) {
  const { selected, setSelected } = useSelection();
  return (
    <input
      type="checkbox"
      aria-label={`Sélectionner ${label}`}
      checked={selected.has(id)}
      onChange={(event) => {
        const next = new Set(selected);
        if (event.target.checked) next.add(id);
        else next.delete(id);
        setSelected(next);
      }}
      className="h-3.5 w-3.5 shrink-0 rounded border-gray-300"
    />
  );
}

export function BulkActionBar({ kind, selectableIds }: { kind: keyof typeof BULK_ACTIONS; selectableIds: string[] }) {
  const { selected, setSelected } = useSelection();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const action = BULK_ACTIONS[kind];
  // La sélection est recoupée avec ce qui est encore éligible à l'écran.
  const ids = selectableIds.filter((id) => selected.has(id));
  const allSelected = ids.length > 0 && ids.length === selectableIds.length;

  const run = async () => {
    setLoading(true);
    try {
      const response = await fetch(action.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action.body(ids)),
      });
      const data = await response.json().catch(() => ({})) as BulkResponse;
      if (!response.ok) {
        setMessage({ tone: 'error', text: data.error ?? 'Action impossible' });
      } else {
        setMessage({ tone: data.failures?.length ? 'error' : 'ok', text: action.summary(data) });
        setSelected(new Set());
        router.refresh();
      }
    } catch {
      setMessage({ tone: 'error', text: 'Erreur réseau : vérifiez le résultat avant de relancer.' });
    } finally {
      setLoading(false);
      setConfirming(false);
    }
  };

  if (selectableIds.length === 0 && !message) return null;

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-xs">
      {selectableIds.length > 0 && (
        <>
          <label className="flex items-center gap-2 text-gray-600">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={(event) => setSelected(new Set(event.target.checked ? selectableIds : []))}
              className="h-3.5 w-3.5 rounded border-gray-300"
            />
            Tout sélectionner sur cette page ({selectableIds.length} éligible{selectableIds.length > 1 ? 's' : ''})
          </label>
          <button
            type="button"
            disabled={ids.length === 0 || loading}
            onClick={() => { setMessage(null); setConfirming(true); }}
            className="rounded-lg bg-gray-900 px-3 py-1.5 font-semibold text-white disabled:opacity-40"
          >
            {action.button} ({ids.length})
          </button>
        </>
      )}
      {message && <span role="status" className={message.tone === 'ok' ? 'text-green-700' : 'text-red-600'}>{message.text}</span>}

      <AdminConfirmDialog
        isOpen={confirming}
        onClose={() => setConfirming(false)}
        title="Confirmer l’action groupée"
        description={action.confirm(ids.length)}
        confirmLabel="Confirmer"
        onConfirm={() => void run()}
        isLoading={loading}
      />
    </div>
  );
}
