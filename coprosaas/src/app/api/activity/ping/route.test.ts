import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
const getSupportSession = vi.fn();

vi.mock('@/lib/support-session', () => ({ getSupportSession }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'client' } } }) } }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ rpc, from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }) }),
}));

describe('POST /api/activity/ping', () => {
  beforeEach(() => {
    rpc.mockReset().mockResolvedValue({ data: 'session-1' });
    getSupportSession.mockReset().mockResolvedValue(null);
  });

  it('n’attribue aucune activité au client pendant une session de support', async () => {
    getSupportSession.mockResolvedValue({ adminId: 'admin' });
    const { POST } = await import('./route');

    expect(await (await POST()).json()).toEqual({ sessionId: null });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('enregistre la session d’une visite normale', async () => {
    const { POST } = await import('./route');

    expect(await (await POST()).json()).toEqual({ sessionId: 'session-1' });
    expect(rpc).toHaveBeenCalledWith('upsert_user_session', { p_user_id: 'client' });
  });
});
