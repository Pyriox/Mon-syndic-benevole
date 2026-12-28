import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const { getUser, insertUserEvent } = vi.hoisted(() => ({ getUser: vi.fn(), insertUserEvent: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser } }) }));
vi.mock('@/lib/user-event-log', () => ({ insertUserEvent }));

import { POST } from './route';

function request(body: object) {
  return new Request('http://localhost/api/log-activity', { method: 'POST', body: JSON.stringify(body) }) as NextRequest;
}

describe('POST /api/log-activity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockResolvedValue({ data: { user: { id: 'u1', email: 'me@example.fr' } } });
  });

  it.each(['admin_user_deleted', 'payment_succeeded'])('refuse le type réservé %s', async (eventType) => {
    const response = await POST(request({ eventType }));

    expect(response.status).toBe(403);
    expect(insertUserEvent).not.toHaveBeenCalled();
  });

  it('ignore toute attribution ou cible fournie par le navigateur', async () => {
    await POST(request({
      eventType: 'ag_created',
      metadata: { agId: 'a', scope: 'admin', impersonatedBy: 'admin@example.fr', targetUserId: 'autre', targetEmail: 'x@y.fr' },
    }));

    expect(insertUserEvent).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', metadata: { agId: 'a' } }));
  });
});
