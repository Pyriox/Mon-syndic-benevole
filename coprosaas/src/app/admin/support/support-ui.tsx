import type { SupportTicketReadState, SupportTicketStatus } from '@/lib/admin-support-types';

export const STATUS_CFG: Record<SupportTicketStatus, { label: string; bg: string; text: string; dot: string }> = {
  ouvert:   { label: 'Ouvert',    bg: 'bg-blue-50',   text: 'text-blue-700',   dot: 'bg-blue-500' },
  en_cours: { label: 'En cours',  bg: 'bg-amber-50',  text: 'text-amber-700',  dot: 'bg-amber-500' },
  resolu:   { label: 'Résolu',    bg: 'bg-green-50',  text: 'text-green-700',  dot: 'bg-green-500' },
};

const READ_STATE_CFG: Record<SupportTicketReadState, { label: string; tone: string }> = {
  waiting_support: { label: 'En attente du support', tone: 'bg-slate-100 text-slate-700' },
  client_unread:   { label: 'Non lu par le client',  tone: 'bg-amber-50 text-amber-700' },
  client_read:     { label: 'Lu par le client',      tone: 'bg-emerald-50 text-emerald-700' },
  no_messages:     { label: 'Nouveau ticket',        tone: 'bg-blue-50 text-blue-700' },
};

export function StatusBadge({ status }: { status: SupportTicketStatus }) {
  const c = STATUS_CFG[status];
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full ${c.bg} ${c.text}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${c.dot}`} />
      {c.label}
    </span>
  );
}

export function ReadStateBadge({ readState }: { readState: SupportTicketReadState }) {
  const cfg = READ_STATE_CFG[readState];
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${cfg.tone}`}>
      {cfg.label}
    </span>
  );
}

export function formatDateFR(d: string) {
  const date = new Date(d);
  const now  = new Date();
  const diff = now.getTime() - date.getTime();
  if (diff < 60_000)          return 'à l\'instant';
  if (diff < 3_600_000)       return `il y a ${Math.floor(diff / 60_000)} min`;
  if (diff < 86_400_000)      return `il y a ${Math.floor(diff / 3_600_000)} h`;
  if (diff < 86_400_000 * 2)  return 'hier';
  return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
}

export function formatDateFull(d: string) {
  return new Date(d).toLocaleString('fr-FR', {
    day: '2-digit', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

export function formatDateShort(d: string) {
  return new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
