import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getUser, getUserById, insertUserEvent, rateLimit } = vi.hoisted(() => ({
  getUser: vi.fn(),
  getUserById: vi.fn(),
  insertUserEvent: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': '1.2.3.4' }) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser } }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ auth: { admin: { getUserById } } }) }));
vi.mock('@/lib/rate-limit', () => ({ rateLimit }));
vi.mock('@/lib/user-event-log', () => ({ insertUserEvent }));

import { logAuthAttemptEvent, logCurrentUserEvent } from './log-user-event';

describe('logCurrentUserEvent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockResolvedValue({ data: { user: { id: 'u1', email: 'Me@Example.fr' } } });
  });

  it('attribue l’événement à l’utilisateur de la session, jamais à un identifiant fourni', async () => {
    await logCurrentUserEvent({ eventType: 'lot_added', userId: 'someone-else', metadata: { scope: 'admin', lotId: 'l1' } } as never);
    expect(insertUserEvent).toHaveBeenCalledWith(expect.objectContaining({
      email: 'Me@Example.fr',
      userId: 'u1',
      metadata: { lotId: 'l1' },
    }));
  });

  it.each(['admin_role_granted', 'subscription_created', 'payment_failed', 'account_confirmed', 'user_registered'])(
    'refuse le type réservé %s',
    async (eventType) => {
      await logCurrentUserEvent({ eventType });
      expect(insertUserEvent).not.toHaveBeenCalled();
    },
  );

  it('ignore les appels sans session', async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    await logCurrentUserEvent({ eventType: 'lot_added' });
    expect(insertUserEvent).not.toHaveBeenCalled();
  });
});

describe('logAuthAttemptEvent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rateLimit.mockResolvedValue(true);
  });

  it('journalise un échec de connexion avec un libellé imposé côté serveur', async () => {
    await logAuthAttemptEvent({ email: ' Bob@Example.fr ', kind: 'login_failed' });
    expect(insertUserEvent).toHaveBeenCalledWith(expect.objectContaining({
      email: 'bob@example.fr',
      eventType: 'login_failed',
      userId: null,
    }));
  });

  it('refuse un type d’événement hors liste blanche', async () => {
    await logAuthAttemptEvent({ email: 'bob@example.fr', kind: 'admin_role_granted' as never });
    expect(insertUserEvent).not.toHaveBeenCalled();
  });

  it('respecte la limitation de débit', async () => {
    rateLimit.mockResolvedValue(false);
    await logAuthAttemptEvent({ email: 'bob@example.fr', kind: 'login_failed' });
    expect(insertUserEvent).not.toHaveBeenCalled();
  });

  it('ne journalise une inscription que pour un compte récent dont l’e-mail correspond', async () => {
    getUserById.mockResolvedValue({ data: { user: { id: 'u1', email: 'bob@example.fr', created_at: new Date().toISOString() } } });
    await logAuthAttemptEvent({ email: 'bob@example.fr', kind: 'user_registered', userId: 'u1' });
    expect(insertUserEvent).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'user_registered', userId: 'u1' }));

    insertUserEvent.mockClear();
    getUserById.mockResolvedValue({ data: { user: { id: 'u1', email: 'autre@example.fr', created_at: new Date().toISOString() } } });
    await logAuthAttemptEvent({ email: 'bob@example.fr', kind: 'user_registered', userId: 'u1' });
    expect(insertUserEvent).not.toHaveBeenCalled();

    getUserById.mockResolvedValue({ data: { user: { id: 'u1', email: 'bob@example.fr', created_at: '2020-01-01T00:00:00Z' } } });
    await logAuthAttemptEvent({ email: 'bob@example.fr', kind: 'user_registered', userId: 'u1' });
    expect(insertUserEvent).not.toHaveBeenCalled();
  });
});
