import { beforeEach, describe, expect, it, vi } from 'vitest';

const getSessionMock = vi.fn();
const getClaimsMock = vi.fn();
const isAdminUserMock = vi.fn();

vi.mock('@supabase/ssr', () => ({
  createServerClient: vi.fn(() => ({
    auth: {
      getSession: getSessionMock,
      getClaims: getClaimsMock,
    },
  })),
}));

vi.mock('@/lib/admin-config', () => ({
  isAdminUser: isAdminUserMock,
}));

function buildRequest(url: string) {
  const nextUrl = new URL(url);

  return {
    nextUrl: {
      pathname: nextUrl.pathname,
      searchParams: nextUrl.searchParams,
      clone: () => new URL(nextUrl.toString()),
    },
    cookies: {
      getAll: () => [],
      set: vi.fn(),
    },
  };
}

describe('proxy auth flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSessionMock.mockResolvedValue({ data: { session: null } });
    getClaimsMock.mockResolvedValue({ data: null, error: null });
    isAdminUserMock.mockResolvedValue(false);
  });

  it('laisse /login accessible quand le cookie de session est périmé', async () => {
    getSessionMock.mockResolvedValue({
      data: {
        session: {
          user: { id: 'stale-user' },
        },
      },
    });
    getClaimsMock.mockResolvedValue({
      data: null,
      error: { message: 'Auth session missing' },
    });

    const { proxy } = await import('./proxy');
    const response = await proxy(buildRequest('https://example.com/login') as never);

    expect(response.headers.get('location')).toBeNull();
    expect(getClaimsMock).toHaveBeenCalledTimes(1);
  });

  it('redirige /login vers /dashboard quand la session est validée', async () => {
    getSessionMock.mockResolvedValue({
      data: {
        session: {
          user: { id: 'user-1' },
        },
      },
    });
    getClaimsMock.mockResolvedValue({
      data: { claims: { sub: 'user-1' } },
      error: null,
    });

    const { proxy } = await import('./proxy');
    const response = await proxy(buildRequest('https://example.com/login') as never);

    expect(response.headers.get('location')).toBe('https://example.com/dashboard');
  });

  it('n’ouvre que l’écran de réactivation à un compte en attente de suppression', async () => {
    getClaimsMock.mockResolvedValue({
      data: { claims: { sub: 'user-3', app_metadata: { pending_deletion: { scheduled_for: '2027-01-27T00:00:00Z' } } } },
      error: null,
    });
    const { proxy } = await import('./proxy');

    const blocked = await proxy(buildRequest('https://example.com/dashboard') as never);
    expect(blocked.headers.get('location')).toBe('https://example.com/compte-suppression');

    const screen = await proxy(buildRequest('https://example.com/compte-suppression') as never);
    expect(screen.headers.get('location')).toBeNull();
  });

  it('laisse /dashboard accessible quand le JWT est valide', async () => {
    getSessionMock.mockResolvedValue({ data: { session: null } });
    getClaimsMock.mockResolvedValue({
      data: { claims: { sub: 'user-2' } },
      error: null,
    });

    const { proxy } = await import('./proxy');
    const response = await proxy(buildRequest('https://example.com/dashboard') as never);

    expect(response.headers.get('location')).toBeNull();
    expect(getClaimsMock).toHaveBeenCalledTimes(1);
  });
});
