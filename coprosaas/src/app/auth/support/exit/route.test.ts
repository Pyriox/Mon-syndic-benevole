import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getSupportSession: vi.fn(),
  signOut: vi.fn(),
  deleteCookie: vi.fn(),
  logAdminAction: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ delete: mocks.deleteCookie }) }));
vi.mock('@/lib/support-session', () => ({ getSupportSession: mocks.getSupportSession, SUPPORT_COOKIE: 'support_session' }));
vi.mock('@/lib/user-event-log', () => ({ logAdminAction: mocks.logAdminAction }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'target', email: 'a@example.fr' } } }), signOut: mocks.signOut },
  }),
}));

import { POST } from './route';

const request = () => new NextRequest('http://localhost/auth/support/exit', { method: 'POST' });

describe('POST /auth/support/exit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSupportSession.mockResolvedValue({ sessionId: 's', adminId: 'admin', adminEmail: 'admin@example.fr' });
    mocks.signOut.mockResolvedValue({ error: null });
  });

  it('ne ferme que la session de support, puis journalise', async () => {
    const response = await POST(request());

    expect(response.status).toBe(303);
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(mocks.deleteCookie).toHaveBeenCalledWith('support_session');
    expect(mocks.logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      eventType: 'admin_impersonation_closed',
      metadata: { targetUserId: 'target' },
    }));
  });

  it('ne déconnecte jamais une session normale', async () => {
    mocks.getSupportSession.mockResolvedValue(null);
    await POST(request());

    expect(mocks.signOut).not.toHaveBeenCalled();
  });
});
