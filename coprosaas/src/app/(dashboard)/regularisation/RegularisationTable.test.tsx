// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./actions', () => ({
  updateSoldeReprise: vi.fn().mockResolvedValue({}),
  updateModeLigne: vi.fn().mockResolvedValue({}),
}));

describe('RegularisationTable', () => {
  it('affiche « Doit » en rouge et « Avoir » en vert, et suit les lignes après un recalcul', async () => {
    const { default: RegularisationTable } = await import('./RegularisationTable');
    const ligne = (id: string, montantReel: number, balance: number) => ({
      id,
      coproprietaire_id: `copro-${id}`,
      montant_appele: 100,
      montant_reel: montantReel,
      solde_reprise: 0,
      balance,
      mode: 'en_attente' as const,
      coproprietaires: { id: `copro-${id}`, prenom: 'Alice', nom: id, raison_sociale: null },
    });
    const table = (lignes: ReturnType<typeof ligne>[]) => (
      <RegularisationTable isCloture={false} isSyndic canWrite lignes={lignes} />
    );

    const { rerender } = render(table([ligne('a', 150, 50), ligne('b', 80, -20)]));

    expect(screen.getAllByText(/Doit 50,00\s?€/)[0].className).toContain('text-red-600');
    expect(screen.getAllByText(/Avoir 20,00\s?€/)[0].className).toContain('text-green-700');

    rerender(table([ligne('c', 175, 75)]));

    expect(screen.getAllByText(/Doit 75,00\s?€/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Avoir 20,00\s?€/)).toBeNull();
  });
});
