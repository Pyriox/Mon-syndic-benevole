// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AideInitialData } from './AideClient';

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: vi.fn(),
  }),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({}),
}));

vi.mock('@/lib/supabase/lazy-client', () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          order: async () => ({ data: [{ id: 'm-1', author: 'admin', content: 'Voici la réponse du support.', created_at: '2026-12-02T10:00:00Z' }] }),
        }),
      }),
    }),
  }),
}));

function buildInitial(overrides: Partial<AideInitialData> = {}): AideInitialData {
  return {
    name: 'Jean-Pierre Vernaet',
    email: 'jean@example.com',
    userRole: 'syndic',
    selectedCoproId: 'copro-1',
    selectedCoproName: 'Résidence des Lilas',
    tickets: [],
    unreadTicketIds: [],
    ...overrides,
  };
}

describe('AideClient', () => {
  afterEach(() => {
    cleanup();
  });

  it('personnalise la FAQ pour la vue copropriétaire', async () => {
    const { default: AideClient } = await import('./AideClient');

    render(<AideClient initial={buildInitial({ userRole: 'copropriétaire' })} />);

    expect(screen.getByText(/Comment consulter mon solde/i)).not.toBeNull();
    expect(screen.queryByText(/Comment inviter mes copropriétaires sur la plateforme/i)).toBeNull();
    expect(screen.getByText(/Pour les questions sur vos charges, vos appels de fonds ou les décisions de la copropriété, contactez directement votre syndic/i)).not.toBeNull();
    expect(screen.getByRole('heading', { name: /support technique/i })).not.toBeNull();
    expect(screen.getByRole('heading', { name: /aide copropriétaire/i })).not.toBeNull();
    expect(screen.getByText(/Le support traite uniquement les problèmes techniques liés à votre espace/i)).not.toBeNull();
  });

  it('affiche la vue syndic quand l’utilisateur gère la copropriété sélectionnée', async () => {
    const { default: AideClient } = await import('./AideClient');

    render(<AideClient initial={buildInitial()} />);

    expect(screen.getByRole('heading', { name: /aide & contact/i })).not.toBeNull();
    expect(screen.getByText(/Comment inviter mes copropriétaires sur la plateforme/i)).not.toBeNull();
    expect(screen.queryByText(/Comment consulter mon solde/i)).toBeNull();
  });

  it('affiche une aide syndic lisible et pertinente sur le paramétrage', async () => {
    const { default: AideClient } = await import('./AideClient');

    render(<AideClient initial={buildInitial()} />);

    expect(screen.getByRole('heading', { name: /Questions fréquentes/i })).not.toBeNull();
    expect(screen.getByText(/Questions sur le syndic bénévole et l'application/i)).not.toBeNull();
    expect(screen.getByText(/Quelles sont les étapes pour configurer ma copropriété et émettre mon premier appel de fonds/i)).not.toBeNull();
    expect(screen.getByRole('link', { name: /^Lots$/i })).not.toBeNull();
    expect(screen.getByText(/Où régler les tantièmes et les clés de répartition spéciales/i)).not.toBeNull();
    expect(screen.queryByText(/l&apos;application/i)).toBeNull();
  });

  it('ouvre la conversation visée par le lien, et propose de rouvrir un ticket résolu en répondant', async () => {
    const { default: AideClient } = await import('./AideClient');

    render(
      <AideClient
        requestedTicketId="ticket-1"
        initial={buildInitial({
          tickets: [{ id: 'ticket-1', subject: 'Facture introuvable', status: 'resolu', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-02T10:00:00Z' }],
        })}
      />
    );

    expect(await screen.findByText('Voici la réponse du support.')).not.toBeNull();
    expect(screen.getByText(/il sera rouvert/i)).not.toBeNull();
    expect(screen.getByPlaceholderText('Ajouter un message…')).not.toBeNull();
  });

  it('affiche immédiatement les tickets fournis par le serveur', async () => {
    const { default: AideClient } = await import('./AideClient');

    render(
      <AideClient
        initial={buildInitial({
          tickets: [{
            id: 'ticket-1',
            subject: 'Facture introuvable',
            status: 'ouvert',
            created_at: '2026-12-01T10:00:00Z',
            updated_at: '2026-12-02T10:00:00Z',
          }],
          unreadTicketIds: ['ticket-1'],
        })}
      />
    );

    expect(screen.getByText('Facture introuvable')).not.toBeNull();
    expect(screen.getByText('Nouveau')).not.toBeNull();
  });
});
