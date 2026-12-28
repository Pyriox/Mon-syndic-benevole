import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getRequestAdmin: vi.fn(),
  isAdminUser: vi.fn(),
  findUser: vi.fn(),
  rateLimit: vi.fn(),
  logAdminAction: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/admin-request', () => ({ getRequestAdmin: mocks.getRequestAdmin }));
vi.mock('@/lib/admin-config', () => ({ isAdminUser: mocks.isAdminUser }));
vi.mock('@/lib/admin-auth-users', () => ({ findAdminAuthUserByEmail: mocks.findUser }));
vi.mock('@/lib/rate-limit', () => ({ rateLimit: mocks.rateLimit, getClientIp: () => '127.0.0.1' }));
vi.mock('@/lib/user-event-log', () => ({ logAdminAction: mocks.logAdminAction }));

import { openSupportLink } from '@/lib/support-session';
import { POST } from './route';

function request(email: string) {
  return new NextRequest('http://localhost/api/admin/impersonate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
}

describe('POST /api/admin/impersonate', () => {
  const generateLink = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getRequestAdmin.mockResolvedValue({
      user: { id: 'admin', email: 'admin@example.fr' },
      admin: { auth: { admin: { generateLink } } },
    });
    mocks.rateLimit.mockResolvedValue(true);
    mocks.findUser.mockResolvedValue({ id: 'target' });
    mocks.isAdminUser.mockResolvedValue(false);
    generateLink.mockResolvedValue({ data: { properties: { hashed_token: 'hash-secret' } }, error: null });
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'cle-de-test');
  });

  it('ne génère rien pour une adresse sans compte (le compte serait créé)', async () => {
    mocks.findUser.mockResolvedValue(null);
    const response = await POST(request('inconnu@example.fr'));

    expect(response.status).toBe(404);
    expect(generateLink).not.toHaveBeenCalled();
  });

  it('refuse l’impersonation d’un administrateur', async () => {
    mocks.isAdminUser.mockResolvedValue(true);
    const response = await POST(request('autre-admin@example.fr'));

    expect(response.status).toBe(400);
    expect(generateLink).not.toHaveBeenCalled();
  });

  it('remet un lien chiffré et journalise le compte visé', async () => {
    const response = await POST(request(' Alice@Example.fr '));
    const { link } = await response.json() as { link: string };
    const url = new URL(link);

    expect(url.pathname).toBe('/auth/support');
    expect(link).not.toContain('hash-secret');
    expect(openSupportLink(url.searchParams.get('t')!)).toEqual(expect.objectContaining({
      tokenHash: 'hash-secret', targetUserId: 'target', adminId: 'admin',
    }));
    expect(mocks.logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.objectContaining({ targetEmail: 'alice@example.fr', targetUserId: 'target' }),
    }));
  });
});
