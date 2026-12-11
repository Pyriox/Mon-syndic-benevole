// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
}));

vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props}>{children}</a>
  ),
}));

describe('CookieBanner', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_GTM_ID', 'GTM-TEST');
    vi.stubEnv('NEXT_PUBLIC_GA_ID', 'G-TEST');

    window.gtag = vi.fn();
    window.dataLayer = [];
    document.getElementById('msb-google-tag')?.remove();
    localStorage.clear();
    document.cookie = '';
    window.history.replaceState({}, '', '/blog/test');
    Object.defineProperty(document, 'title', {
      value: 'Article test',
      configurable: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });

  it('enregistre un refus, efface les cookies Google et peut se rouvrir', async () => {
    document.cookie = '_ga=refused-test; path=/';

    const { default: CookieBanner } = await import('./CookieBanner');
    render(<CookieBanner />);

    fireEvent.click(screen.getByRole('button', { name: /Tout refuser/i }));

    await waitFor(() => {
      expect(screen.queryByRole('region', { name: /Consentement aux cookies/i })).toBeNull();
    });

    const stored = JSON.parse(localStorage.getItem('cookie_consent') ?? '{}');
    expect(stored.value).toBe('refused');
    expect(document.cookie).not.toContain('_ga=refused-test');

    window.dispatchEvent(new Event('show-cookie-banner'));

    expect(await screen.findByRole('region', { name: /Consentement aux cookies/i })).not.toBeNull();
  });

  it('enregistre une acceptation, charge Google et compte la page en cours une seule fois', async () => {
    const { default: CookieBanner } = await import('./CookieBanner');
    render(<CookieBanner />);

    expect(document.getElementById('msb-google-tag')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Tout accepter/i }));

    await waitFor(() => {
      expect(screen.queryByRole('region', { name: /Consentement aux cookies/i })).toBeNull();
    });

    const stored = JSON.parse(localStorage.getItem('cookie_consent') ?? '{}');
    expect(stored.value).toBe('accepted');
    expect(document.getElementById('msb-google-tag')).not.toBeNull();
    expect(window.dataLayer.filter((event) => event.event === 'virtual_pageview')).toHaveLength(1);
  });

  it('ne charge pas Google après un refus', async () => {
    const { default: CookieBanner } = await import('./CookieBanner');
    render(<CookieBanner />);

    fireEvent.click(screen.getByRole('button', { name: /Tout refuser/i }));

    await waitFor(() => {
      expect(screen.queryByRole('region', { name: /Consentement aux cookies/i })).toBeNull();
    });

    expect(document.getElementById('msb-google-tag')).toBeNull();
    expect(window.dataLayer).toEqual([]);
  });
});
