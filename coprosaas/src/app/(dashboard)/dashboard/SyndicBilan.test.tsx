// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { construireBilan, type DonneesExercice } from '@/lib/bilan-exercice';

const getBilanSyndic = vi.fn();
vi.mock('@/lib/cached-queries', () => ({ getBilanSyndic }));

const donnees = (montantDepense: number): DonneesExercice => ({
  ags: [],
  resolutions: [],
  appels: [{ id: 'a', titre: 'Appel', statut: 'publie', type_appel: 'budget_previsionnel', montant_total: 1000, montant_fonds_travaux: 100, date_echeance: '2026-01-04' }],
  lignes: [{ appel_de_fonds_id: 'a', coproprietaire_id: 'c', montant_du: 1000, paye: true }],
  depenses: [{ id: 'd', titre: 'Assurance', montant: montantDepense, date_depense: '2026-02-01', categorie: 'assurance' }],
});

async function afficher(montantDepense: number) {
  getBilanSyndic.mockResolvedValue({
    bilan: construireBilan(donnees(montantDepense), 2026, new Date('2027-01-01T12:00:00Z')),
    regularisationCloturee: false,
    fondsTravauxCumule: 100,
  });
  const { SyndicBilanExercice } = await import('./SyndicBilan');
  render(await SyndicBilanExercice({ coproId: 'copro', coproprieteNom: 'Résidence', annee: 2026 }));
}

describe('SyndicBilanExercice', () => {
  afterEach(cleanup);

  it('dit en une phrase que les comptes sont à l’équilibre, fonds de travaux en réserve', async () => {
    await afficher(900);
    expect(screen.getByText('Les comptes 2026 sont à l’équilibre')).toBeTruthy();
    expect(screen.getByText(/Mis en réserve/)).toBeTruthy();
    expect(screen.getByText('Tous les appels sont payés')).toBeTruthy();
  });

  it('annonce ce qui reste à réclamer quand les dépenses dépassent les appels', async () => {
    await afficher(1200);
    expect(screen.getByText(/300,00\s€ à réclamer aux copropriétaires/)).toBeTruthy();
    expect(screen.getByText(/Dépassement de 300,00/)).toBeTruthy();
  });
});
