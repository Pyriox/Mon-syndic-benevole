import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const { getRequestAdmin, isAdminUser } = vi.hoisted(() => ({
  getRequestAdmin: vi.fn(),
  isAdminUser: vi.fn(),
}));
vi.mock('@/lib/admin-request', () => ({ getRequestAdmin }));
vi.mock('@/lib/admin-config', () => ({ isAdminUser }));
vi.mock('@/lib/user-event-log', () => ({ logAdminAction: vi.fn() }));

import { PATCH } from './route';
import { POST as postNote } from '../notes/route';

const TICKET = '123e4567-e89b-12d3-a456-426614174000';
const ADMIN = '223e4567-e89b-12d3-a456-426614174000';

function request(body: unknown) {
  return new Request('http://localhost/api/support', { method: 'POST', body: JSON.stringify(body) }) as NextRequest;
}

describe('assignation et notes internes', () => {
  const upsert = vi.fn();
  const remove = vi.fn();
  const insert = vi.fn();
  const from = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    upsert.mockResolvedValue({ error: null });
    remove.mockResolvedValue({ error: null });
    insert.mockResolvedValue({ error: null });
    from.mockReturnValue({ upsert, insert, delete: () => ({ eq: remove }) });
    isAdminUser.mockResolvedValue(true);
    getRequestAdmin.mockResolvedValue({ user: { id: ADMIN, email: 'admin@example.fr' }, admin: { from } });
  });

  it('refuse un non-administrateur sans rien écrire', async () => {
    getRequestAdmin.mockResolvedValue(null);
    expect((await PATCH(request({ ticketId: TICKET, adminId: ADMIN }))).status).toBe(403);
    expect((await postNote(request({ ticketId: TICKET, content: 'x' }))).status).toBe(403);
    expect(from).not.toHaveBeenCalled();
  });

  it('n’assigne qu’à un administrateur, et désassigne avec adminId null', async () => {
    isAdminUser.mockResolvedValue(false);
    expect((await PATCH(request({ ticketId: TICKET, adminId: ADMIN }))).status).toBe(422);
    expect(upsert).not.toHaveBeenCalled();

    expect((await PATCH(request({ ticketId: TICKET, adminId: null }))).status).toBe(200);
    expect(remove).toHaveBeenCalledWith('ticket_id', TICKET);
  });

  it('écrit une note dans support_notes, jamais dans les messages visibles du client', async () => {
    expect((await postNote(request({ ticketId: TICKET, content: ' à rappeler ' }))).status).toBe(200);
    expect(from).toHaveBeenCalledTimes(1);
    expect(from).toHaveBeenCalledWith('support_notes');
    expect(insert).toHaveBeenCalledWith({ ticket_id: TICKET, author_id: ADMIN, author_email: 'admin@example.fr', content: 'à rappeler' });
  });
});
