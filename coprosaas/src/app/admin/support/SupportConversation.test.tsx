// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SupportConversation from './SupportConversation';

vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => children }));

const ticket = {
  id: 'ticket', user_email: 'client@example.fr', user_name: 'Client', subject: 'Question', status: 'en_cours' as const,
  created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z',
  last_message_author: 'client' as const, last_message_at: '2026-12-01T10:00:00Z',
  read_state: 'waiting_support' as const, has_unread_admin_messages: false, assigned_admin_id: null,
  user_id: null, requester_role: null, topic: null, copropriete_id: null, copropriete_nom: null,
};

const posts = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'POST');

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => new Response(
    JSON.stringify(init?.method ? {} : { messages: [], notes: [], hasMore: false }),
    { status: 200 },
  ));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('note interne et réponse au client', () => {
  it('envoie la note à l’API des notes, sans reporter son texte dans la réponse au client', async () => {
    render(<SupportConversation ticket={ticket} admins={[]} onChanged={() => undefined} />);

    fireEvent.click(screen.getByRole('button', { name: 'Note interne' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'client difficile' } });
    fireEvent.click(screen.getByRole('button', { name: 'Répondre au client' }));
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Note interne' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter la note' }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0][0]).toBe('/api/support/notes');
  });

  it('ne propose que la note interne sur un ticket résolu', () => {
    render(<SupportConversation ticket={{ ...ticket, status: 'resolu' }} admins={[]} onChanged={() => undefined} />);
    expect(screen.queryByRole('button', { name: 'Envoyer au client' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Ajouter la note' })).toBeTruthy();
  });
});
