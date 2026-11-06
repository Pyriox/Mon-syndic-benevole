// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AdminAppelActions from './AdminAppelActions';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const appel = {
  id: 'appel', titre: 'Premier appel', statut: 'brouillon', date_echeance: '2027-01-15',
  montant_total: 100, montant_fonds_travaux: 0,
  description: JSON.stringify([{ libelle: 'Entretien', categorie: 'entretien', montant: 100, repartition_type: 'generale' }]),
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('actions admin sur un appel', () => {
  it('modifie les postes du brouillon sans toucher au type du poste', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));
    render(<AdminAppelActions appel={appel} />);
    fireEvent.click(screen.getByRole('button', { name: 'Modifier' }));
    fireEvent.click(screen.getByLabelText('Modifier le budget et sa répartition'));
    fireEvent.change(screen.getByLabelText('Montant (€)'), { target: { value: '150.25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body).toMatchObject({ action: 'edit', postes: [{ libelle: 'Entretien', categorie: 'entretien', montant: 150.25 }] });
  });

  it('affiche le refus de suppression sans fermer la confirmation', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: 'Paiements présents' }), { status: 409 }));
    render(<AdminAppelActions appel={{ ...appel, statut: 'publie' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer définitivement' }));
    expect(await screen.findByText('Paiements présents')).toBeTruthy();
  });

  it('ne propose pas de modifier ou annuler un appel annulé', () => {
    render(<AdminAppelActions appel={{ ...appel, statut: 'annulee' }} />);
    expect(screen.queryByRole('button', { name: 'Modifier' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Supprimer' })).toBeTruthy();
  });
});
