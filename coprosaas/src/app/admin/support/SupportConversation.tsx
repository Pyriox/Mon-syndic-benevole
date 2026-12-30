'use client';

// Conversation d'un ticket. Montée avec key={ticket.id} : l'état repart de zéro à chaque ticket.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle, ChevronDown, Circle, Lock, Mail, RefreshCw, Send, Shield, User } from 'lucide-react';
import {
  SUPPORT_NOTE_MAX_LENGTH,
  type AdminSupportTicket,
  type SupportAdmin,
  type SupportMessage,
  type SupportMessagesPage,
  type SupportNote,
  type SupportTicketStatus,
} from '@/lib/admin-support-types';
import { formatDateFull, formatDateShort, ReadStateBadge, STATUS_CFG } from './support-ui';
import { usePolling } from './usePolling';

const POLL_MS = 20_000;

type ComposerMode = 'reply' | 'note';

async function fetchMessagesPage(ticketId: string, before?: string): Promise<SupportMessagesPage> {
  const params = new URLSearchParams({ ticketId });
  if (before) params.set('before', before);
  const res = await fetch(`/api/support/messages?${params.toString()}`);
  if (!res.ok) throw new Error('Chargement impossible');
  return res.json();
}

async function sendJson(url: string, method: 'POST' | 'PATCH', body: object): Promise<{ emailWarning?: boolean }> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({})) as { message?: string; emailWarning?: boolean };
  if (!res.ok) throw new Error(data.message ?? 'Erreur');
  return data;
}

function mergeMessages(previous: SupportMessage[], incoming: SupportMessage[]): SupportMessage[] {
  const byId = new Map(previous.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

export default function SupportConversation({
  ticket,
  admins,
  onChanged,
}: {
  ticket: AdminSupportTicket;
  admins: SupportAdmin[];
  onChanged: () => void;
}) {
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [notes, setNotes] = useState<SupportNote[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [actionError, setActionError] = useState('');
  const [emailWarning, setEmailWarning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<ComposerMode>('reply');
  // Brouillons distincts : un texte saisi en note interne ne peut pas partir au client.
  const [replyDraft, setReplyDraft] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);
  const initialized = useRef(false);
  const shouldScroll = useRef(false);

  const load = useCallback(async () => {
    try {
      const page = await fetchMessagesPage(ticket.id);
      if (!initialized.current) {
        initialized.current = true;
        shouldScroll.current = true;
        setHasMore(page.hasMore);
      }
      setMessages((previous) => mergeMessages(previous, page.messages));
      setNotes(page.notes);
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [ticket.id]);

  // setState uniquement après l'attente réseau : pas de rendu en cascade au montage.
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);
  usePolling(load, POLL_MS);

  useEffect(() => {
    if (shouldScroll.current && messages.length > 0) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
      shouldScroll.current = false;
    }
  }, [messages, notes]);

  const loadOlder = async () => {
    const oldest = messages[0];
    if (!oldest) return;
    setLoadingOlder(true);
    try {
      const page = await fetchMessagesPage(ticket.id, oldest.created_at);
      setHasMore(page.hasMore);
      setMessages((previous) => mergeMessages(previous, page.messages));
    } catch {
      setActionError('Impossible de charger les messages plus anciens');
    } finally {
      setLoadingOlder(false);
    }
  };

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setActionError('');
    setEmailWarning(false);
    try {
      await action();
      onChanged();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Erreur réseau');
    } finally {
      setBusy(false);
    }
  };

  const resolved = ticket.status === 'resolu';
  const roleLabel = ticket.requester_role === 'syndic' ? 'Syndic' : ticket.requester_role === 'coproprietaire' ? 'Copropriétaire' : null;
  const userHref = ticket.user_id
    ? `/admin/utilisateurs/${ticket.user_id}?from=${encodeURIComponent(`/admin/support?ticket=${ticket.id}`)}`
    : `/admin/utilisateurs?q=${encodeURIComponent(ticket.user_email)}`;
  const activeMode: ComposerMode = resolved ? 'note' : mode;
  const draft = activeMode === 'note' ? noteDraft : replyDraft;
  const setDraft = activeMode === 'note' ? setNoteDraft : setReplyDraft;

  const submit = () => {
    const content = draft.trim();
    if (!content) return;
    void run(async () => {
      if (activeMode === 'note') {
        await sendJson('/api/support/notes', 'POST', { ticketId: ticket.id, content });
        setNoteDraft('');
      } else {
        const result = await sendJson('/api/support/reply', 'POST', { ticketId: ticket.id, message: content });
        setReplyDraft('');
        setEmailWarning(!!result.emailWarning);
      }
      shouldScroll.current = true;
      await load();
    });
  };

  const changeStatus = (status: SupportTicketStatus) => {
    void run(async () => { await sendJson('/api/support/status', 'PATCH', { ticketId: ticket.id, status }); });
  };

  const assign = (adminId: string) => {
    void run(async () => { await sendJson('/api/support/assign', 'PATCH', { ticketId: ticket.id, adminId: adminId || null }); });
  };

  // Les notes antérieures au plus vieux message chargé apparaissent avec l'historique correspondant.
  const oldestLoaded = hasMore && messages[0] ? Date.parse(messages[0].created_at) : 0;
  const timeline = [
    ...messages.map((message) => ({ at: Date.parse(message.created_at), key: message.id, node: <MessageBubble msg={message} /> })),
    ...notes
      .filter((note) => Date.parse(note.created_at) >= oldestLoaded)
      .map((note) => ({ at: Date.parse(note.created_at), key: `note-${note.id}`, node: <NoteBubble note={note} /> })),
  ].sort((a, b) => a.at - b.at);

  return (
    <>
      <div className="px-5 py-4 border-b border-gray-100 flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-gray-900 truncate">{ticket.subject}</h2>
          <p className="text-xs text-gray-500 mt-0.5">
            <span className="font-medium">{ticket.user_name}</span>
            {' · '}{ticket.user_email}
            {' · '}créé le {formatDateFull(ticket.created_at)}
          </p>
          {(roleLabel || ticket.topic || ticket.copropriete_id) && (
            <p className="text-xs text-gray-500 mt-0.5">
              {[roleLabel, ticket.topic].filter(Boolean).join(' · ')}
              {ticket.copropriete_id && (
                <>
                  {roleLabel || ticket.topic ? ' · ' : ''}
                  <Link href={`/admin/coproprietes/${ticket.copropriete_id}`} className="text-blue-700 hover:underline">
                    {ticket.copropriete_nom ?? 'Copropriété'}
                  </Link>
                </>
              )}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
            <ReadStateBadge readState={ticket.read_state} />
            <Link href={userHref} className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-1 font-medium text-indigo-700 hover:border-indigo-300">
              <User size={11} /> Voir l’utilisateur
            </Link>
            <Link href={`/admin/emails?q=${encodeURIComponent(ticket.user_email)}`} className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-2 py-1 font-medium text-gray-700 hover:border-gray-300">
              <Mail size={11} /> Historique e-mails
            </Link>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={ticket.assigned_admin_id ?? ''}
            onChange={(e) => assign(e.target.value)}
            disabled={busy}
            aria-label="Assigner le ticket"
            className="max-w-[180px] rounded-full border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-700"
          >
            <option value="">Non assigné</option>
            {admins.map((admin) => <option key={admin.id} value={admin.id}>{admin.email}</option>)}
          </select>
          <StatusSelector current={ticket.status} loading={busy} onChange={changeStatus} />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto overflow-x-hidden px-5 py-4 flex flex-col gap-3" style={{ minHeight: 0, maxHeight: '60vh' }}>
        {loadError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex items-center justify-between gap-2">
            <span>Impossible de charger la conversation.</span>
            <button type="button" onClick={() => void load()} className="font-semibold underline">Réessayer</button>
          </div>
        )}
        {hasMore && (
          <button type="button" onClick={() => void loadOlder()} disabled={loadingOlder} className="self-center text-xs text-indigo-600 hover:underline disabled:opacity-50">
            {loadingOlder ? 'Chargement…' : 'Voir les messages plus anciens'}
          </button>
        )}
        {loading ? (
          <div className="flex items-center justify-center py-10">
            <RefreshCw size={20} className="animate-spin text-gray-500" />
          </div>
        ) : timeline.length === 0 && !loadError ? (
          <div className="text-center py-10">
            <p className="text-xs text-gray-500">Aucun message dans ce ticket</p>
          </div>
        ) : (
          timeline.map((item) => <div key={item.key}>{item.node}</div>)
        )}
        <div ref={bottomRef} />
      </div>

      {resolved && (
        <div className="border-t border-gray-100 px-5 py-3 bg-green-50 flex items-center gap-2">
          <CheckCircle size={14} className="text-green-600 shrink-0" />
          <p className="text-xs text-green-700 font-medium">Ce ticket est résolu.</p>
          <button type="button" onClick={() => changeStatus('ouvert')} className="ml-auto text-xs text-green-700 underline hover:no-underline">
            Rouvrir
          </button>
        </div>
      )}

      <form
        onSubmit={(e) => { e.preventDefault(); submit(); }}
        className={`border-t px-4 py-3 flex flex-col gap-2 ${activeMode === 'note' ? 'border-yellow-200 bg-yellow-50' : 'border-gray-100 bg-gray-50/60'}`}
      >
        {!resolved && (
          <div className="flex gap-1">
            {([['reply', 'Répondre au client'], ['note', 'Note interne']] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setMode(value)}
                aria-pressed={activeMode === value}
                className={`text-xs px-2.5 py-1 rounded-full font-medium border ${activeMode === value ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-600'}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={activeMode === 'note' ? 'Note visible uniquement par les admins… (Ctrl+Entrée)' : 'Répondre au client… (Ctrl+Entrée pour envoyer)'}
          rows={activeMode === 'note' ? 3 : 8}
          maxLength={activeMode === 'note' ? SUPPORT_NOTE_MAX_LENGTH : 10000}
          className="w-full resize-y text-sm border border-gray-200 bg-white rounded-xl px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          disabled={busy}
        />
        {actionError && <p role="alert" className="text-xs text-red-600">{actionError}</p>}
        {emailWarning && (
          <p className="text-xs text-amber-600">Réponse enregistrée mais l&apos;email n&apos;a pas pu être envoyé au client (Resend).</p>
        )}
        <div className="flex items-center justify-between gap-2">
          <p className="text-[10px] text-gray-500">
            {activeMode === 'note' ? 'Jamais envoyée ni visible par le client.' : 'Un e-mail sera envoyé au client lors de votre réponse.'}
          </p>
          <button
            type="submit"
            disabled={!draft.trim() || busy}
            className={`inline-flex items-center gap-1.5 px-4 py-2 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-lg transition-colors ${activeMode === 'note' ? 'bg-yellow-700 hover:bg-yellow-600' : 'bg-blue-600 hover:bg-blue-500'}`}
          >
            {busy ? <RefreshCw size={13} className="animate-spin" /> : activeMode === 'note' ? <Lock size={13} /> : <Send size={13} />}
            {activeMode === 'note' ? 'Ajouter la note' : 'Envoyer au client'}
          </button>
        </div>
      </form>
    </>
  );
}

function MessageBubble({ msg }: { msg: SupportMessage }) {
  const isAdmin = msg.author === 'admin';
  return (
    <div className={`flex gap-2.5 ${isAdmin ? 'flex-row-reverse' : 'flex-row'}`}>
      <div className={`shrink-0 w-7 h-7 rounded-full flex items-center justify-center mt-0.5 ${isAdmin ? 'bg-blue-100' : 'bg-gray-100'}`}>
        {isAdmin ? <Shield size={13} className="text-blue-600" /> : <User size={13} className="text-gray-500" />}
      </div>
      <div className={`max-w-[80%] min-w-0 ${isAdmin ? 'items-end' : 'items-start'} flex flex-col gap-1`}>
        <div className={`px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap break-words ${
          isAdmin ? 'bg-blue-600 text-white rounded-tr-sm' : 'bg-gray-100 text-gray-800 rounded-tl-sm'
        }`}>
          {msg.content}
        </div>
        <span className="text-[10px] text-gray-500 px-1">
          {isAdmin ? 'Admin · ' : 'Client · '}
          {formatDateShort(msg.created_at)}
          {isAdmin && (
            <span className={`ml-1.5 font-medium ${msg.client_read ? 'text-emerald-600' : 'text-amber-600'}`}>
              · {msg.client_read ? 'Lu' : 'Non lu'}
            </span>
          )}
        </span>
      </div>
    </div>
  );
}

function NoteBubble({ note }: { note: SupportNote }) {
  return (
    <div className="mx-6 rounded-xl border border-yellow-200 bg-yellow-50 px-3.5 py-2.5">
      <p className="flex items-center gap-1 text-[10px] font-semibold text-yellow-800">
        <Lock size={10} /> Note interne · {note.author_email} · {formatDateShort(note.created_at)}
      </p>
      <p className="mt-1 text-sm text-gray-800 whitespace-pre-wrap break-words">{note.content}</p>
    </div>
  );
}

function StatusSelector({ current, loading, onChange }: {
  current: SupportTicketStatus;
  loading: boolean;
  onChange: (status: SupportTicketStatus) => void;
}) {
  const [open, setOpen] = useState(false);
  const cfg = STATUS_CFG[current];

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        disabled={loading}
        className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full border transition-colors ${cfg.bg} ${cfg.text} border-current/20`}
      >
        <Circle size={7} className="fill-current" />
        {cfg.label}
        <ChevronDown size={11} />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 z-20 bg-white border border-gray-200 rounded-xl shadow-lg py-1 min-w-[140px]">
          {(Object.entries(STATUS_CFG) as [SupportTicketStatus, typeof STATUS_CFG[SupportTicketStatus]][]).map(([value, option]) => (
            <button
              key={value}
              type="button"
              onClick={() => { onChange(value); setOpen(false); }}
              className={`w-full text-left flex items-center gap-2 px-3 py-2 text-xs hover:bg-gray-50 transition-colors ${value === current ? 'font-semibold' : ''}`}
            >
              <span className={`w-2 h-2 rounded-full ${option.dot}`} />
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
