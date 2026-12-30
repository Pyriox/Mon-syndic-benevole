'use client';

import { Inbox, Search } from 'lucide-react';
import {
  SUPPORT_PAGE_SIZE,
  type SupportAdmin,
  type SupportAssigneeFilter,
  type SupportListParams,
  type SupportListView,
} from '@/lib/admin-support-types';
import { formatDateFR, ReadStateBadge, StatusBadge } from './support-ui';

const STATUS_FILTERS = [['all', 'Tous'], ['pending', 'En attente'], ['ouvert', 'Ouverts'], ['en_cours', 'En cours'], ['resolu', 'Résolus']] as const;
const ASSIGNEE_FILTERS: ReadonlyArray<readonly [SupportAssigneeFilter, string]> = [['all', 'Tout le monde'], ['me', 'Les miens'], ['none', 'Non assignés']];

export default function SupportTicketList({
  view,
  filters,
  search,
  selectedId,
  admins,
  onSearch,
  onFilter,
  onSelect,
}: {
  view: SupportListView;
  filters: Omit<SupportListParams, 'ticket'>;
  search: string;
  selectedId: string | null;
  admins: SupportAdmin[];
  onSearch: (value: string) => void;
  onFilter: (next: Partial<Omit<SupportListParams, 'ticket'>>) => void;
  onSelect: (id: string) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(view.total / SUPPORT_PAGE_SIZE));
  const adminById = new Map(admins.map((admin) => [admin.id, admin.email]));

  return (
    <div className="w-full md:w-72 shrink-0 flex flex-col gap-2">
      <div className="relative">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="Rechercher…"
          aria-label="Rechercher un ticket"
          className="w-full pl-8 pr-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
        />
      </div>

      <div className="flex gap-1 flex-wrap">
        {STATUS_FILTERS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => onFilter({ status: value, page: 1 })}
            className={`text-xs px-2.5 py-1 rounded-full font-medium transition-colors ${
              filters.status === value ? 'bg-gray-900 text-white' : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'
            }`}
          >
            {label}
            {value !== 'all' && <span className="ml-1 opacity-60">{view.counts[value]}</span>}
          </button>
        ))}
      </div>

      <div className="flex gap-1 flex-wrap">
        {ASSIGNEE_FILTERS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => onFilter({ assignee: value, page: 1 })}
            className={`text-[11px] px-2 py-0.5 rounded-full font-medium border transition-colors ${
              filters.assignee === value ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-1 overflow-y-auto" style={{ maxHeight: 'calc(70vh - 80px)' }}>
        {view.tickets.length === 0 ? (
          <div className="text-center py-10">
            <Inbox size={28} className="mx-auto text-gray-500 mb-2" />
            <p className="text-xs text-gray-500">Aucun ticket</p>
          </div>
        ) : view.tickets.map((ticket) => {
          const assignee = ticket.assigned_admin_id ? adminById.get(ticket.assigned_admin_id) : null;
          return (
            <button
              key={ticket.id}
              type="button"
              onClick={() => onSelect(ticket.id)}
              className={`text-left w-full px-3 py-3 rounded-xl border transition-all ${
                selectedId === ticket.id ? 'bg-white border-blue-200 shadow-sm' : 'bg-white border-gray-100 hover:border-gray-200 hover:shadow-sm'
              }`}
            >
              <div className="flex items-start justify-between gap-1 mb-1">
                <span className="text-xs font-semibold text-gray-900 truncate flex-1">{ticket.user_name}</span>
                <span className="shrink-0 text-[10px] text-gray-500" title="Dernier message">{formatDateFR(ticket.last_message_at ?? ticket.created_at)}</span>
              </div>
              <p className="text-[11px] text-gray-500 truncate mb-1">{ticket.user_email}</p>
              <p className="text-xs text-gray-600 truncate mb-1.5">{ticket.subject}</p>
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusBadge status={ticket.status} />
                <ReadStateBadge readState={ticket.read_state} />
                {assignee && (
                  <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700" title={`Assigné à ${assignee}`}>
                    {assignee.split('@')[0]}
                  </span>
                )}
              </div>
            </button>
          );
        })}
        {totalPages > 1 && (
          <div className="flex items-center justify-between px-1 pt-2 text-[11px] text-gray-500">
            <span>Page {view.page}/{totalPages}</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onFilter({ page: Math.max(1, view.page - 1) })}
                disabled={view.page <= 1}
                className="rounded border border-gray-200 px-2 py-1 disabled:opacity-40"
              >
                Précédent
              </button>
              <button
                type="button"
                onClick={() => onFilter({ page: Math.min(totalPages, view.page + 1) })}
                disabled={view.page >= totalPages}
                className="rounded border border-gray-200 px-2 py-1 disabled:opacity-40"
              >
                Suivant
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
