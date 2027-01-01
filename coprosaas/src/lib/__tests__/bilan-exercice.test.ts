import { describe, expect, it } from 'vitest';
import { brouillonsAPublier, construireBilan, echeancesACreer, syntheseBilan, type DonneesExercice } from '../bilan-exercice';

const resolution = (id: string, type: string, titre: string, extra: Record<string, unknown> = {}) => ({
  id, ag_id: 'ag-2026', titre, statut: 'approuvee', type_resolution: type,
  budget_postes: null, fonds_travaux_montant: null, montant_travaux: null, ...extra,
});

const donnees: DonneesExercice = {
  ags: [{ id: 'ag-2026', titre: 'AGO 2026', date_ag: '2026-03-08T11:00:00Z', statut: 'terminee' }],
  resolutions: [
    resolution('r1', 'budget_previsionnel', 'Vote du budget prévisionnel 2027', {
      budget_postes: [{ libelle: 'Assurance', montant: 550, categorie: 'assurance' }, { libelle: 'Syndic', montant: 780 }],
    }),
    resolution('r2', 'fonds_travaux', 'Cotisation fonds de travaux 2027', { fonds_travaux_montant: 200 }),
    resolution('r3', 'calendrier_financement', 'Calendrier 2027', {
      budget_postes: [{ libelle: '2027-01-05', montant: 0 }, { libelle: '2027-05-04', montant: 0 }],
    }),
  ],
  appels: [
    { id: 'a26', titre: 'Appel 2026', statut: 'publie', type_appel: 'budget_previsionnel', montant_total: 1000, montant_fonds_travaux: 100, date_echeance: '2026-01-04' },
    { id: 'annule', titre: 'Annulé', statut: 'annulee', type_appel: 'budget_previsionnel', montant_total: 9999, date_echeance: '2026-02-01' },
    { id: 'a27', titre: 'Appel 2027 — 1/2', statut: 'brouillon', type_appel: 'budget_previsionnel', montant_total: 765, date_echeance: '2027-01-05' },
  ],
  lignes: [
    { appel_de_fonds_id: 'a26', coproprietaire_id: 'c1', montant_du: 600, paye: true },
    { appel_de_fonds_id: 'a26', coproprietaire_id: 'c2', montant_du: 400, paye: false },
  ],
  depenses: [
    { id: 'd25', titre: 'Assurance 2025', montant: 400, date_depense: '2025-06-01', categorie: 'assurance' },
    { id: 'd26', titre: 'Assurance', montant: 500, date_depense: '2026-01-04', categorie: 'assurance' },
  ],
};
const maintenant = new Date('2027-01-01T12:00:00+01:00');

describe('construireBilan', () => {
  it('ignore les appels annulés et sépare le fonds de travaux sur un exercice passé', () => {
    const bilan = construireBilan(donnees, 2026, maintenant);
    expect(bilan.statut).toBe('passe');
    expect(bilan.appele).toMatchObject({ total: 1000, fondsTravaux: 100, charges: 900, nbAppels: 1 });
    expect(bilan.encaisse).toBe(600);
    expect(bilan.resteAEncaisser).toBe(400);
    expect(bilan.ecartAppelDepense).toBe(400);
    expect(bilan.tendance).toEqual({ pct: 25, anneeReference: 2025 });
  });

  it('présente le budget voté, le calendrier et la comparaison par catégorie', () => {
    const bilan = construireBilan(donnees, 2027, maintenant);
    expect(bilan.budget).toMatchObject({ charges: 1330, fondsTravaux: 200 });
    expect(bilan.echeances.map((e) => e.statut)).toEqual(['brouillon', 'a_creer']);
    expect(bilan.comparaison).toContainEqual({ categorie: 'assurance', vote: 550, depense: 0 });
    // Aucune dépense au 1er janvier 2026 : pas de comparaison trompeuse avec l'année entière.
    expect(bilan.tendance).toBeNull();
  });

  it('retient la révision la plus récente du budget', () => {
    const revise: DonneesExercice = {
      ...donnees,
      ags: [...donnees.ags, { id: 'ag-2027', titre: 'AGE', date_ag: '2027-02-01', statut: 'terminee' }],
      resolutions: [
        ...donnees.resolutions,
        { ...resolution('r4', 'revision_budget', 'Révision du budget 2027', { budget_postes: [{ libelle: 'Total', montant: 1500 }] }), ag_id: 'ag-2027' },
      ],
    };
    expect(construireBilan(revise, 2027, maintenant).budget.charges).toBe(1500);
  });

  it('ne signale un brouillon qu’à 30 jours de son échéance', () => {
    const brouillon = (date_echeance: string) => [{ ...donnees.appels[2], date_echeance }];
    expect(brouillonsAPublier(brouillon('2027-05-04'), maintenant)).toEqual([]);
    expect(brouillonsAPublier(brouillon('2027-01-31'), maintenant)).toHaveLength(1);
    expect(brouillonsAPublier(brouillon('2026-12-01'), maintenant)).toHaveLength(1);
  });

  it('présente le fonds de travaux à part, sans le compter dans les dépenses', () => {
    const { lignes, total } = syntheseBilan(construireBilan(donnees, 2026, maintenant));
    expect(lignes).toEqual([
      { libelle: 'Charges courantes', vote: null, appele: 900, depense: 500 },
      { libelle: 'Fonds de travaux', vote: null, appele: 100, depense: null },
    ]);
    expect(total).toMatchObject({ appele: 1000, depense: 500 });
  });

  it('signale une échéance votée proche sans appel', () => {
    const sansAppel = { ...donnees, appels: donnees.appels.filter((a) => a.id !== 'a27') };
    expect(echeancesACreer(sansAppel, maintenant)).toEqual([{ date: '2027-01-05', annee: 2027, jours: 4 }]);
    expect(echeancesACreer(donnees, maintenant)).toEqual([]);
  });
});
