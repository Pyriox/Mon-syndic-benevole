import { describe, expect, it } from 'vitest';
import { grouperResolutionsAg, postesTravaux, budgetVotePourExercice, type BudgetResolution } from '../ag-import';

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

  it('garde la catégorie choisie pour les travaux, « travaux » à défaut', () => {
    const avecCategorie = resolution('travaux', { budget_postes: [
      { libelle: 'Cabine', montant: 400, categorie: 'ascenseur' },
      { libelle: 'Peinture', montant: 100 },
    ] });
    expect(postesTravaux(avecCategorie).map((p) => p.categorie)).toEqual(['ascenseur', 'travaux']);
  });

  it('conserve la clé de répartition, y compris si le montant a été corrigé', () => {
    expect(postesTravaux(facade)).toMatchObject([{ libelle: 'Façade A', montant: '1000', repartition_cible: 'Bâtiment A' }]);
    expect(postesTravaux({ ...facade, montant_travaux: 1200 })).toMatchObject([{ montant: '1200', repartition_cible: 'Bâtiment A' }]);
  });

  it('retrouve le budget voté d’un exercice, avec son fonds de travaux', () => {
    const agId = (r: BudgetResolution) => ({ ...r, ag_id: 'ag' });
    const votees = [
      agId(resolution('budget_previsionnel', { titre: 'Budget prévisionnel', budget_postes: [{ libelle: 'Assurance', montant: 1330 }] })),
      agId(resolution('fonds_travaux', { fonds_travaux_montant: 200 })),
    ];
    const ags = [{ id: 'ag', date_ag: '2026-11-20' }];

    // Sans année dans le titre, le budget vise l'année qui suit l'AG.
    expect(budgetVotePourExercice(ags, votees, 2027)).toMatchObject({ budget: 1330, fondsTravaux: 200 });
    expect(budgetVotePourExercice(ags, votees, 2026)).toBeNull();
  });

  it('rattache une révision sans année au budget de l’année de l’AG', () => {
    const revision = { ...resolution('revision_budget', { titre: "Révision du budget de l'exercice en cours", budget_postes: [{ libelle: 'Assurance', montant: 1500 }] }), ag_id: 'ag' };
    const ags = [{ id: 'ag', date_ag: '2027-06-10' }];

    expect(budgetVotePourExercice(ags, [revision], 2027)).toMatchObject({ budget: 1500 });
    expect(budgetVotePourExercice(ags, [revision], 2028)).toBeNull();
  });
});
