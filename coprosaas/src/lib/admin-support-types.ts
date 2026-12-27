// Types partagés entre le serveur et les composants client du support admin (aucun import serveur ici).

export const SUPPORT_PAGE_SIZE = 12;
export const SUPPORT_MESSAGES_PAGE_SIZE = 50;
export const SUPPORT_NOTE_MAX_LENGTH = 5000;

export type SupportTicketStatus = 'ouvert' | 'en_cours' | 'resolu';
export type SupportTicketReadState = 'waiting_support' | 'client_unread' | 'client_read' | 'no_messages';
export type SupportAssigneeFilter = 'all' | 'me' | 'none';

export type AdminSupportTicket = {
  id: string;
  user_email: string;
  user_name: string;
  subject: string;
  status: SupportTicketStatus;
  created_at: string;
  updated_at: string;
  last_message_author: 'client' | 'admin' | null;
  last_message_at: string | null;
  read_state: SupportTicketReadState;
  has_unread_admin_messages: boolean;
  assigned_admin_id: string | null;
};

export type SupportMessage = {
  id: string;
  ticket_id: string;
  author: 'client' | 'admin';
  content: string;
  created_at: string;
  client_read?: boolean | null;
};

export type SupportNote = {
  id: string;
  ticket_id: string;
  author_email: string;
  content: string;
  created_at: string;
};

export type SupportAdmin = { id: string; email: string };

export type SupportCounts = { total: number; ouvert: number; en_cours: number; resolu: number };

export type SupportListParams = {
  status: 'all' | SupportTicketStatus;
  q: string;
  assignee: SupportAssigneeFilter;
  page: number;
  ticket: string | null;
};

export type SupportListView = {
  tickets: AdminSupportTicket[];
  total: number;
  page: number;
  counts: SupportCounts;
  /** Ticket demandé par `ticket`, même s'il n'est pas sur la page affichée. */
  selected: AdminSupportTicket | null;
  error: string | null;
};

export type SupportMessagesPage = {
  messages: SupportMessage[];
  hasMore: boolean;
  /** Notes internes, renvoyées uniquement avec la page la plus récente. */
  notes: SupportNote[];
};
