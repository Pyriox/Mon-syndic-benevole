// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('gtag helpers', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_GTM_ID', 'GTM-TEST');
    vi.stubEnv('NEXT_PUBLIC_GA_ID', 'G-TEST');

    window.gtag = vi.fn();
    window.dataLayer = [];
    document.getElementById('msb-google-tag')?.remove();
    delete window.__msbLastPageview;
    localStorage.clear();
    document.cookie = '';
    window.history.replaceState({}, '', '/tarifs?plan=confort');
    Object.defineProperty(document, 'title', {
      value: 'Tarifs',
      configurable: true,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('n’envoie ni pageview ni événement sans consentement analytics', async () => {
    localStorage.setItem(
      'cookie_consent',
      JSON.stringify({
        value: 'refused',
        timestamp: Date.now(),
        preferences: { analytics: false, ads: false },
      })
    );

    const { pageview, trackAnonymousEvent, trackEvent } = await import('../gtag');

    pageview('/tarifs?plan=confort');
    trackAnonymousEvent('click_cta', { location: 'pricing' });
    trackEvent('begin_checkout', { plan_id: 'confort' });
    trackEvent('purchase', {
      transaction_id: 'sub_123',
      value: 300,
      currency: 'EUR',
    });

    expect(window.dataLayer).toEqual([]);
    expect(window.gtag).not.toHaveBeenCalled();
  });

  it('envoie les événements avec consentement analytics', async () => {
    localStorage.setItem(
      'cookie_consent',
      JSON.stringify({
        value: 'accepted',
        timestamp: Date.now(),
        preferences: { analytics: true, ads: true },
      })
    );

    const { pageview, trackAnonymousEvent, trackEvent } = await import('../gtag');

    pageview('/tarifs?plan=confort');
    trackAnonymousEvent('click_cta', { location: 'pricing', email: 'a@b.fr' });
    trackEvent('purchase', { value: 300, currency: 'EUR' });

    const pageViewEvent = window.dataLayer.find((event) => event.event === 'virtual_pageview');
    expect(pageViewEvent).toEqual(expect.objectContaining({ measurement_mode: 'consented', consent_state: 'granted' }));
    expect(pageViewEvent).not.toHaveProperty('page_path');

    const ctaEvent = window.dataLayer.find((event) => event.event === 'click_cta');
    expect(ctaEvent).toEqual(expect.objectContaining({ location: 'pricing', anonymize_ip: true }));
    expect(ctaEvent).not.toHaveProperty('email');

    expect(window.dataLayer).toEqual(
      expect.arrayContaining([expect.objectContaining({ event: 'purchase', value: 300, currency: 'EUR' })])
    );
  });

  it('ne charge Google qu’après consentement et pas après un refus', async () => {
    document.getElementById('msb-google-tag')?.remove();
    const { denyConsent, grantConsent, loadGoogleTagging } = await import('../gtag');

    denyConsent();
    expect(document.getElementById('msb-google-tag')).toBeNull();

    grantConsent();
    const script = document.getElementById('msb-google-tag') as HTMLScriptElement | null;
    expect(script?.src).toContain('googletagmanager.com/gtm.js?id=GTM-TEST');

    loadGoogleTagging();
    expect(document.querySelectorAll('#msb-google-tag')).toHaveLength(1);
  });

  it('ignore une pageview dupliquée sur la même URL', async () => {
    localStorage.setItem(
      'cookie_consent',
      JSON.stringify({
        value: 'accepted',
        timestamp: Date.now(),
        preferences: { analytics: true, ads: true },
      })
    );

    const { pageview } = await import('../gtag');

    pageview('/tarifs?plan=confort');
    pageview('/tarifs?plan=confort');

    expect(window.dataLayer.filter((event) => event.event === 'virtual_pageview')).toHaveLength(1);
  });

  it('n’envoie pas de pageview générique pour les routes internes du SaaS', async () => {
    localStorage.setItem(
      'cookie_consent',
      JSON.stringify({
        value: 'accepted',
        timestamp: Date.now(),
        preferences: { analytics: true, ads: true },
      })
    );

    const { pageview } = await import('../gtag');

    pageview('/dashboard');
    pageview('/documents');
    pageview('/login');

    expect(window.dataLayer.filter((event) => event.event === 'virtual_pageview')).toHaveLength(0);
  });

  it('ignore les URLs d’auth sensibles dans les pageviews génériques', async () => {
    localStorage.setItem(
      'cookie_consent',
      JSON.stringify({
        value: 'accepted',
        timestamp: Date.now(),
        preferences: { analytics: true, ads: true },
      })
    );

    const { pageview } = await import('../gtag');

    pageview('/auth/confirm?token_hash=secret123&code=authcode&type=recovery&next=https://evil.example');

    const pageViewEvent = window.dataLayer.find((event) => event.event === 'virtual_pageview');
    expect(pageViewEvent).toBeUndefined();
  });

  it('ignore un double envoi immédiat sur la même URL après changement de consentement', async () => {
    const { pageview } = await import('../gtag');

    localStorage.setItem(
      'cookie_consent',
      JSON.stringify({
        value: 'refused',
        timestamp: Date.now(),
        preferences: { analytics: false, ads: false },
      })
    );
    pageview('/tarifs?plan=confort');

    localStorage.setItem(
      'cookie_consent',
      JSON.stringify({
        value: 'accepted',
        timestamp: Date.now(),
        preferences: { analytics: true, ads: true },
      })
    );
    pageview('/tarifs?plan=confort');

    expect(window.dataLayer.filter((event) => event.event === 'virtual_pageview')).toHaveLength(1);
  });

  it('envoie seulement l’événement standard quand le consentement analytics est accordé', async () => {
    localStorage.setItem(
      'cookie_consent',
      JSON.stringify({
        value: 'accepted',
        timestamp: Date.now(),
        preferences: { analytics: true, ads: true },
      })
    );

    const { trackConsentAwareEvent } = await import('../gtag');

    trackConsentAwareEvent({
      standardEvent: 'sign_up',
      anonymousEvent: 'sign_up_anonymous',
      params: { method: 'email', role: 'syndic' },
    });

    expect(window.dataLayer.filter((event) => event.event === 'sign_up')).toHaveLength(1);
    expect(window.dataLayer.filter((event) => event.event === 'sign_up_anonymous')).toHaveLength(0);
  });

  it('n’envoie aucun événement quand le consentement analytics est refusé', async () => {
    localStorage.setItem(
      'cookie_consent',
      JSON.stringify({
        value: 'refused',
        timestamp: Date.now(),
        preferences: { analytics: false, ads: false },
      })
    );

    const { trackConsentAwareEvent } = await import('../gtag');

    trackConsentAwareEvent({
      standardEvent: 'login',
      anonymousEvent: 'login_anonymous',
      params: { method: 'email' },
    });

    expect(window.dataLayer.filter((event) => event.event === 'login')).toHaveLength(0);
    expect(window.dataLayer.filter((event) => event.event === 'login_anonymous')).toHaveLength(0);
  });

  it('supprime les cookies Google existants lors d’un refus', async () => {
    const { denyConsent } = await import('../gtag');

    document.cookie = '_ga=abc.123; path=/';
    document.cookie = '_gid=xyz.456; path=/';

    denyConsent();

    expect(window.gtag).toHaveBeenCalledWith(
      'consent',
      'update',
      expect.objectContaining({
        analytics_storage: 'denied',
        ad_storage: 'denied',
      })
    );
    expect(document.cookie).not.toContain('_ga=abc.123');
    expect(document.cookie).not.toContain('_gid=xyz.456');
  });
});
