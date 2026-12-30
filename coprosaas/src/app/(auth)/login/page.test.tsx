// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const replaceMock = vi.fn();
const prefetchMock = vi.fn();
const signInWithPasswordMock = vi.fn();
const redirectToDashboardMock = vi.fn();
let searchParams = new URLSearchParams();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    replace: replaceMock,
    prefetch: prefetchMock,
  }),
  useSearchParams: () => searchParams,
}));

vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props}>{children}</a>
  ),
}));

vi.mock('@/components/ui/SiteLogo', () => ({
  default: () => <div data-testid="site-logo" />,
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      signInWithPassword: signInWithPasswordMock,
      resend: vi.fn(),
    },
  }),
}));

vi.mock('@/lib/gtag', () => ({
  trackAnonymousEvent: vi.fn(),
  trackConsentAwareEvent: vi.fn(),
}));

vi.mock('@/lib/actions/log-user-event', () => ({
  logAuthAttemptEvent: vi.fn(() => Promise.resolve()),
  logCurrentUserEvent: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/lib/auth-redirect', () => ({
  redirectToDashboard: redirectToDashboardMock,
}));

describe('LoginPage', () => {
  afterEach(() => {
    cleanup();
    searchParams = new URLSearchParams();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    signInWithPasswordMock.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    });
  });

  it('force une navigation complète vers /dashboard après connexion réussie', async () => {
    const { default: LoginPage } = await import('./page');

    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText(/adresse email/i), {
      target: { value: 'tpn.fabien@gmail.com' },
    });
    fireEvent.change(screen.getByLabelText(/mot de passe/i, { selector: 'input' }), {
      target: { value: 'secret1234' },
    });

    fireEvent.click(screen.getByRole('button', { name: /se connecter/i }));

    await waitFor(() => {
      expect(redirectToDashboardMock).toHaveBeenCalledTimes(1);
    });

    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('renvoie vers la demande de support visée après connexion', async () => {
    searchParams = new URLSearchParams({ ticket: '123e4567-e89b-12d3-a456-426614174000' });
    const { default: LoginPage } = await import('./page');

    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText(/adresse email/i), { target: { value: 'alice@example.com' } });
    fireEvent.change(screen.getByLabelText(/mot de passe/i, { selector: 'input' }), { target: { value: 'secret1234' } });
    fireEvent.click(screen.getByRole('button', { name: /se connecter/i }));

    await waitFor(() => {
      expect(redirectToDashboardMock).toHaveBeenCalledWith('/aide?ticket=123e4567-e89b-12d3-a456-426614174000');
    });
  });
});
