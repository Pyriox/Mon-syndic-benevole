import { describe, expect, it } from 'vitest';

import { buildAppelPostes, buildPersonalDetailRows, computeAppelLignes, repartirVersements, splitPostesByVersements } from '../appel-repartition';

const lot = (id: string, coproprietaire: string, tantiemes: number, groupes: string[] = []) => ({
  id, coproprietaire_id: coproprietaire, tantiemes, groupes_repartition: groupes, tantiemes_groupes: {},
});
const sumCents = (rows: { montant: number }[]) => rows.reduce((total, row) => total + Math.round(row.montant * 100), 0);

describe('répartition des appels de fonds', () => {
  it('ventile une série au centime près, par versement et par poste', () => {
    const postes = [{ libelle: 'A', montant: 100 }, { libelle: 'B', montant: 100 }, { libelle: 'C', montant: 0.5 }];
    const versements = [66.84, 66.83, 66.83];
    const result = splitPostesByVersements(postes, versements);

    expect(result.map(sumCents)).toEqual(versements.map((v) => Math.round(v * 100)));
    for (const poste of postes) {
      expect(sumCents(result.flat().filter((row) => row.libelle === poste.libelle))).toBe(Math.round(poste.montant * 100));
    }
  });

  it('refuse des postes qui ne correspondent pas au montant de l’appel', () => {
    const result = computeAppelLignes(
      { montant_total: 200, description: JSON.stringify([{ libelle: 'Assurance', montant: 200 }]), montant_fonds_travaux: 50 },
      [lot('l1', 'c1', 100)],
    );
    expect(result).toHaveProperty('error', expect.stringContaining('ne correspond pas'));
  });

  it('refuse un groupe sans lot au lieu de répartir sur tous les copropriétaires', () => {
    const description = JSON.stringify([{ libelle: 'Ascenseur', montant: 90, repartition_type: 'groupe', repartition_cible: 'Bât. B' }]);
    const result = computeAppelLignes({ montant_total: 90, description }, [lot('l1', 'c1', 100, ['Bât. A'])]);
    expect(result).toHaveProperty('error', expect.stringContaining('Bât. B'));
  });

  it('attribue le fonds de travaux selon les clés de chaque poste, pas au prorata', () => {
    const description = JSON.stringify([
      { libelle: 'Ascenseur', montant: 1000, repartition_type: 'groupe', repartition_cible: 'A' },
      { libelle: 'Fonds de travaux (ALUR)', categorie: 'fonds_travaux_alur', montant: 200 },
    ]);
    const result = computeAppelLignes(
      { montant_total: 1200, description, montant_fonds_travaux: 200 },
      [lot('l1', 'c1', 100, ['A']), lot('l2', 'c2', 100)],
    );

    expect(result).toMatchObject({ lignes: [
      { coproprietaire_id: 'c1', montant: 1100, montant_fonds_travaux: 100 },
      { coproprietaire_id: 'c2', montant: 100, montant_fonds_travaux: 100 },
    ] });
  });

  it('absorbe les centimes pour que lignes et postes totalisent exactement l’appel', () => {
    const appel = {
      montant_total: 560,
      description: JSON.stringify([{ libelle: 'Assurance', montant: 279.99 }, { libelle: 'Entretien', montant: 280 }]),
    };
    const result = computeAppelLignes(appel, [lot('l1', 'c1', 333), lot('l2', 'c2', 333), lot('l3', 'c3', 334)]);

    expect('lignes' in result && sumCents(result.lignes)).toBe(56000);
    expect(sumCents(buildAppelPostes(appel))).toBe(56000);
    expect(repartirVersements(1000, 3)).toEqual([333.33, 333.33, 333.34]);
  });

  it('totalise le montant dû dans le détail personnel, report compris', () => {
    const appel = {
      montant_total: 200,
      description: JSON.stringify([{ libelle: 'Assurance', montant: 150 }, { libelle: 'Fonds de travaux (ALUR)', montant: 50 }]),
      montant_fonds_travaux: 50,
    };
    const rows = buildPersonalDetailRows(appel, { montant_du: 120, regularisation_ajustement: 20 });

    expect(rows.map((row) => [row.libelle, row.montant])).toEqual([
      ['Assurance', 75],
      ['Fonds de travaux (ALUR)', 25],
      ['Report du solde antérieur', 20],
    ]);
  });
});
