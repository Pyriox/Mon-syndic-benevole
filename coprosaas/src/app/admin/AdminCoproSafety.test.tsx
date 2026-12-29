// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AdminCoproActions from './AdminCoproActions';
import AdminCoproprietaireActions from './AdminCoproprietaireActions';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const fiche = {
  id: 'f', nom: 'Durand', prenom: null, raison_sociale: null, telephone: null, email: 'a@example.fr',
  adresse: null, complement_adresse: null, code_postal: null, ville: null, solde: 0, user_id: 'compte',
};

describe('actions admin sur une copropriété', () => {
  it('avertit que Stripe ne suit pas la réassignation du syndic', () => {
    render(<AdminCoproActions coproId="c" coproNom="Les Tilleuls" inlineMode hasSubscription stripeCustomerId="cus_1" />);

    fireEvent.click(screen.getByRole('button', { name: 'Réassigner le syndic' }));
    expect(screen.getByText(/L'ancien syndic peut continuer à payer/)).toBeTruthy();
  });

  it('signale une erreur réseau et laisse les actions disponibles', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('réseau'));
    render(<AdminCoproActions coproId="c" coproNom="Les Tilleuls" inlineMode />);

    fireEvent.click(screen.getByRole('button', { name: 'Modifier' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    expect(await screen.findByText(/Erreur réseau/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Enregistrer' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('avertit que changer l’e-mail d’une fiche liée change l’identifiant de connexion', () => {
    render(<AdminCoproprietaireActions cp={fiche} />);
    fireEvent.click(screen.getByTitle('Modifier'));
    expect(screen.queryByText(/identifiant de connexion/)).toBeNull();

    fireEvent.change(screen.getByDisplayValue('a@example.fr'), { target: { value: 'b@example.fr' } });
    expect(screen.getByText(/identifiant de connexion/)).toBeTruthy();
  });
});
