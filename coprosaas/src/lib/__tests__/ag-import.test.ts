import { describe, expect, it } from 'vitest';
import { grouperResolutionsAg, postesTravaux, type BudgetResolution } from '../ag-import';

const resolution = (type: string, extra: Partial<BudgetResolution> = {}): BudgetResolution => ({
  id: type, titre: type, type_resolution: type, budget_postes: null, fonds_travaux_montant: null, montant_travaux: null, ...extra,
});
const facade = resolution('travaux', {
  montant_travaux: 1000,
  budget_postes: [{ libelle: 'Façade A', montant: 1000, repartition_type: 'groupe', repartition_cible: 'Bâtiment A' }],
});

describe('import des résolutions d’AG', () => {
  it('garde les travaux hors de l’appel de budget, sans perdre le fonds travaux', () => {
    const entrees = grouperResolutionsAg([
      resolution('budget_previsionnel'),
      resolution('fonds_travaux'),
      resolution('calendrier_financement', { budget_postes: [{ libelle: '2027-01-01', montant: 0 }] }),
      facade,
    ]);
    expect(entrees.map((e) => e.resolutions.map((r) => r.type_resolution))).toEqual([['budget_previsionnel', 'fonds_travaux'], ['travaux']]);
    expect(entrees.map((e) => e.votedDates)).toEqual([['2027-01-01'], []]);
    expect(grouperResolutionsAg([resolution('fonds_travaux'), facade])).toHaveLength(2);
  });

  it('conserve la clé de répartition, y compris si le montant a été corrigé', () => {
    expect(postesTravaux(facade)).toMatchObject([{ libelle: 'Façade A', montant: '1000', repartition_cible: 'Bâtiment A' }]);
    expect(postesTravaux({ ...facade, montant_travaux: 1200 })).toMatchObject([{ montant: '1200', repartition_cible: 'Bâtiment A' }]);
  });
});
