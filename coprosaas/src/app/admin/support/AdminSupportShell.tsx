'use client';
// ============================================================
// AdminSupportShell — messagerie support admin
// Liste paginée côté serveur, rafraîchie automatiquement (polling onglet visible).
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, LifeBuoy, MessageSquare, RefreshCw } from 'lucide-react';
import type { SupportAdmin, SupportListParams, SupportListView } from '@/lib/admin-support-types';
import SupportConversation from './SupportConversation';
import SupportTicketList from './SupportTicketList';
import { usePolling } from './usePolling';

const POLL_MS = 20_000;
const SEARCH_DEBOUNCE_MS = 300;

export type AdminSupportShellProps = {
  initialView: SupportListView;
  initialParams: SupportListParams;
  admins: SupportAdmin[];
};

export default function AdminSupportShell({ initialView, initialParams, admins }: AdminSupportShellProps) {
  const [view, setView] = useState(initialView);
  const [filters, setFilters] = useState({
    status: initialParams.status,
    q: initialParams.q,
    assignee: initialParams.assignee,
    page: initialView.page,
  });
  const [search, setSearch] = useState(initialParams.q);
  const [selectedId, setSelectedId] = useState<string | null>(initialParams.ticket ?? initialView.tickets[0]?.id ?? null);
  const [refreshing, setRefreshing] = useState(false);
  const [listError, setListError] = useState(!!initialView.error);
  const requestSeq = useRef(0);
  const searchTimer = useRef<number | undefined>(undefined);

  const loadTickets = useCallback(async () => {
    const seq = ++requestSeq.current;
    const params = new URLSearchParams({ status: filters.status, q: filters.q, assignee: filters.assignee, page: String(filters.page) });
    if (selectedId) params.set('ticket', selectedId);
    try {
      const res = await fetch(`/api/support/tickets?${params.toString()}`);
      if (!res.ok) throw new Error();
      const data = await res.json() as SupportListView;
      // Une réponse plus ancienne que la dernière demande est ignorée.
      if (seq !== requestSeq.current) return;
      setView(data);
      setListError(false);
    } catch {
      if (seq === requestSeq.current) setListError(true);
    } finally {
      if (seq === requestSeq.current) setRefreshing(false);
    }
  }, [filters, selectedId]);

  // setState uniquement après l'attente réseau : pas de rendu en cascade au montage.
  useEffect(() => { queueMicrotask(() => void loadTickets()); }, [loadTickets]);
  usePolling(loadTickets, POLL_MS);

  useEffect(() => () => window.clearTimeout(searchTimer.current), []);

  const handleSearch = (value: string) => {
    setSearch(value);
    window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => {
      setFilters((current) => ({ ...current, q: value.trim(), page: 1 }));
    }, SEARCH_DEBOUNCE_MS);
  };

  const selectTicket = (id: string) => {
    setSelectedId(id);
    // L'adresse suit le ticket affiché : elle peut être copiée ou rechargée.
    const url = new URL(window.location.href);
    url.searchParams.set('ticket', id);
    window.history.replaceState(null, '', url);
  };

  const selectedTicket = view.tickets.find((ticket) => ticket.id === selectedId)
    ?? (view.selected?.id === selectedId ? view.selected : null);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <LifeBuoy size={20} className="text-indigo-600" />
            Support
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            {view.counts.total} ticket{view.counts.total !== 1 ? 's' : ''} au total
            {view.counts.ouvert > 0 && (
              <span className="ml-2 inline-flex items-center gap-1 text-xs font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">
                <AlertCircle size={10} /> {view.counts.ouvert} ouvert{view.counts.ouvert > 1 ? 's' : ''}
              </span>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => { setRefreshing(true); void loadTickets(); }}
          disabled={refreshing}
          className="flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-800 border border-gray-200 bg-white rounded-lg px-3 py-2 transition-colors"
        >
          <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
          Actualiser
        </button>
      </div>

      {listError && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          Impossible de charger les tickets. Vérifiez que les migrations du support sont appliquées, puis actualisez.
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'En attente de réponse', value: view.counts.pending, tone: view.counts.pending > 0 ? 'bg-red-50 text-red-700 border-red-200' : 'bg-slate-50 text-slate-700 border-slate-200' },
          { label: 'Tickets ouverts', value: view.counts.ouvert, tone: 'bg-blue-50 text-blue-700 border-blue-200' },
          { label: 'En cours', value: view.counts.en_cours, tone: 'bg-amber-50 text-amber-700 border-amber-200' },
          { label: 'Résolus', value: view.counts.resolu, tone: 'bg-green-50 text-green-700 border-green-200' },
        ].map((item) => (
          <div key={item.label} className={`rounded-xl border px-4 py-3 ${item.tone}`}>
            <p className="text-lg font-bold">{item.value}</p>
            <p className="text-xs font-semibold mt-0.5">{item.label}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-col md:flex-row gap-5 items-stretch md:items-start" style={{ minHeight: '70vh' }}>
        <SupportTicketList
          view={view}
          filters={filters}
          search={search}
          selectedId={selectedId}
          admins={admins}
          onSearch={handleSearch}
          onFilter={(next) => setFilters((current) => ({ ...current, ...next }))}
          onSelect={selectTicket}
        />

        <div className="flex-1 min-w-0 flex flex-col bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden" style={{ minHeight: '70vh' }}>
          {selectedTicket ? (
            <SupportConversation
              key={selectedTicket.id}
              ticket={selectedTicket}
              admins={admins}
              onChanged={() => void loadTickets()}
            />
          ) : (
            <div className="flex flex-col items-center justify-center flex-1 py-16 text-center">
              <MessageSquare size={36} className="text-gray-200 mb-3" />
              <p className="text-sm text-gray-500">Sélectionnez un ticket pour afficher la conversation</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
