import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getCookie: vi.fn(), getClaims: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: mocks.getCookie }) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getClaims: mocks.getClaims } }) }));

import { getSupportSession, openSupportLink, sealSupportLink, sealSupportSession } from './support-session';

const link = { tokenHash: 'h', targetUserId: 'u', adminId: 'a', adminEmail: 'admin@example.fr' };
const session = { sessionId: 's1', adminId: 'a', adminEmail: 'admin@example.fr' };

describe('sessions de support', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'cle-de-test');
    mocks.getClaims.mockResolvedValue({ data: { claims: { session_id: 's1' } } });
  });
  afterEach(() => vi.useRealTimers());

  it('refuse un lien altéré ou expiré', () => {
    vi.useFakeTimers();
    const token = sealSupportLink({ ...link, expiresAt: Date.now() + 1000 });
    const tampered = `${token.slice(0, -2)}${token.endsWith('AA') ? 'BB' : 'AA'}`;

    expect(openSupportLink(token)).toEqual(expect.objectContaining(link));
    expect(openSupportLink(tampered)).toBeNull();
    vi.advanceTimersByTime(1001);
    expect(openSupportLink(token)).toBeNull();
  });

  it('ne marque que la session pour laquelle le cookie a été émis', async () => {
    mocks.getCookie.mockReturnValue({ value: sealSupportSession(session) });
    expect(await getSupportSession()).toEqual(session);

    mocks.getClaims.mockResolvedValue({ data: { claims: { session_id: 'connexion-ulterieure' } } });
    expect(await getSupportSession()).toBeNull();
  });

  it('n’accepte pas un jeton de lien à la place du cookie de session', async () => {
    mocks.getCookie.mockReturnValue({ value: sealSupportLink({ ...link, ...session, expiresAt: Date.now() + 1000 }) });
    expect(await getSupportSession()).toBeNull();
  });
});
