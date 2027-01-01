// ============================================================
// Règles de répartition des appels de fonds (client et serveur)
// ============================================================
import {
  formatEuros,
  getLotRepartitionGroups,
  getLotTantiemesForRepartitionScope,
  parseBudgetPostesFromDescription,
  repartitionParPostesDetailed,
  type BudgetPosteDescription,
  type RepartitionLotLike,
  type RepartitionPosteInput,
} from '@/lib/utils';

const cents = (value: number) => Math.round((Number(value) || 0) * 100);

export function isFondsTravauxPoste(poste: { libelle: string; categorie?: string | null }): boolean {
  return poste.categorie === 'fonds_travaux_alur' || /fonds\s+de\s+travaux/i.test(poste.libelle);
}

/**
 * Postes d'un appel, avec le fonds de travaux ajouté quand il n'y figure pas déjà.
 * Avec `montant_total`, un écart d'arrondi (anciennes séries) est absorbé par le dernier poste.
 */
export function buildAppelPostes(appel: {
  description?: string | null;
  montant_fonds_travaux?: number | null;
  montant_total?: number | null;
}): BudgetPosteDescription[] {
  const postes = parseBudgetPostesFromDescription(appel.description);
  const montant = appel.montant_fonds_travaux ?? 0;
  if (montant > 0 && !postes.some(isFondsTravauxPoste)) {
    postes.push({
      libelle: 'Fonds de travaux (ALUR)',
      categorie: 'fonds_travaux_alur',
      montant,
      repartition_type: 'generale',
      repartition_cible: null,
    });
  }
  if (appel.montant_total && postes.length > 0) {
    const gap = cents(appel.montant_total) - postes.reduce((total, poste) => total + cents(poste.montant), 0);
    const last = postes[postes.length - 1];
    if (gap !== 0 && Math.abs(gap) <= postes.length + 1 && cents(last.montant) + gap > 0) {
      postes[postes.length - 1] = { ...last, montant: (cents(last.montant) + gap) / 100 };
    }
  }
  return postes;
}

/** Montant en versements égaux au centime près ; le dernier absorbe le reste. */
export function repartirVersements(total: number, nombre: number): number[] {
  const base = Math.floor(cents(total) / nombre);
  return Array.from({ length: nombre }, (_, i) => (i === nombre - 1 ? cents(total) - base * (nombre - 1) : base) / 100);
}

const DELAI_IMPAYE_JOURS = 15;

/** Impayé plus de 15 jours après l'échéance. `aujourdhui` au format AAAA-MM-JJ (Paris). */
export function estEnRetard(dateEcheance: string, aujourdhui: string): boolean {
  return Date.parse(aujourdhui) - Date.parse(dateEcheance.slice(0, 10)) > DELAI_IMPAYE_JOURS * 86_400_000;
}

const normalizeGroup = (value: string | null | undefined) => (value ?? '').trim().replace(/\s+/g, ' ');

export interface AppelLigneCalculee {
  coproprietaire_id: string;
  lot_id: string | null;
  montant: number;
  /** Absent sans détail par poste : le serveur applique alors le prorata. */
  montant_fonds_travaux?: number;
}

export function computeAppelLignes(
  appel: { montant_total: number; description?: string | null; montant_fonds_travaux?: number | null },
  lots: RepartitionLotLike[],
): { lignes: AppelLigneCalculee[] } | { error: string } {
  const owned = lots.filter((lot) => lot.coproprietaire_id);
  if (owned.length === 0) {
    return { error: "Aucun lot avec copropriétaire assigné. Assignez d'abord les copropriétaires aux lots." };
  }

  // Sans postes détaillés (anciens appels), répartition générale du montant.
  const postes = parseBudgetPostesFromDescription(appel.description).length > 0 ? buildAppelPostes(appel) : [];
  if (postes.length > 0) {
    const sum = postes.reduce((total, poste) => total + cents(poste.montant), 0);
    // Un centime d'arrondi par poste au plus (séries créées avant la répartition au centime).
    if (Math.abs(sum - cents(appel.montant_total)) > postes.length + 1) {
      return {
        error: `La somme des postes (${formatEuros(sum / 100)}) ne correspond pas au montant de l'appel (${formatEuros(appel.montant_total)}).`,
      };
    }
  }

  const scopes: RepartitionPosteInput[] = postes.length > 0 ? postes : [{ libelle: '', montant: appel.montant_total }];
  for (const poste of scopes) {
    let scoped = owned;
    const group = poste.repartition_type === 'groupe' ? normalizeGroup(poste.repartition_cible) : '';
    if (group) {
      scoped = owned.filter((lot) => getLotRepartitionGroups(lot).includes(group));
      if (scoped.length === 0) return { error: `Aucun lot avec copropriétaire dans le groupe « ${group} ».` };
    }
    const weight = scoped.reduce(
      (total, lot) => total + getLotTantiemesForRepartitionScope(lot, poste.repartition_type, poste.repartition_cible),
      0,
    );
    if (weight <= 0) return { error: 'La somme des tantièmes est zéro.' };
  }

  const lignes = repartitionParPostesDetailed(appel.montant_total, owned, postes).map((row): AppelLigneCalculee => ({
    coproprietaire_id: row.copId,
    lot_id: row.lotId,
    montant: cents(row.montant) / 100,
    ...(postes.length > 0 ? {
      montant_fonds_travaux: row.details.filter(isFondsTravauxPoste).reduce((sum, detail) => sum + cents(detail.montant), 0) / 100,
    } : {}),
  }));
  if (lignes.length === 0 || lignes.some((ligne) => ligne.montant < 0)) {
    return { error: 'Répartition impossible : vérifiez les tantièmes et les montants des postes.' };
  }
  return { lignes };
}

/**
 * Ventile les postes entre les versements au centime près : chaque versement
 * totalise son montant et chaque poste conserve son total.
 */
export function splitPostesByVersements<T extends { montant: number }>(postes: T[], versements: number[]): T[][] {
  const total = postes.reduce((sum, poste) => sum + cents(poste.montant), 0);
  if (total <= 0) return versements.map(() => []);

  const cumulate = (values: number[]) => values.reduce<number[]>((acc, value) => [...acc, acc[acc.length - 1] + value], [0]);
  const rows = cumulate(versements.map(cents));
  const columns = cumulate(postes.map((poste) => cents(poste.montant)));
  const at = (i: number, j: number) => Math.round((rows[i] * columns[j]) / total);

  return versements.map((_, i) => postes
    .map((poste, j) => ({ ...poste, montant: (at(i + 1, j + 1) - at(i, j + 1) - at(i + 1, j) + at(i, j)) / 100 }))
    .filter((poste) => poste.montant > 0));
}

export interface PersonalDetailRow {
  libelle: string;
  categorie?: string | null;
  montant: number;
}

/**
 * Détail de la quote-part d'un copropriétaire dont le total égale le montant dû.
 * Les lots ont pu changer depuis l'émission : si le détail recalculé ne correspond
 * plus à la ligne, les postes sont répartis au prorata.
 */
export function buildPersonalDetailRows(
  appel: { montant_total: number; description?: string | null; montant_fonds_travaux?: number | null },
  ligne: { montant_du: number; regularisation_ajustement?: number | null },
  details?: PersonalDetailRow[],
): PersonalDetailRow[] {
  const report = cents(ligne.regularisation_ajustement ?? 0);
  const quotePart = cents(ligne.montant_du) - report;
  let rows = details ?? [];
  const sum = rows.reduce((total, row) => total + cents(row.montant), 0);

  if (rows.length === 0 || Math.abs(sum - quotePart) > 2) {
    const ratio = appel.montant_total > 0 ? quotePart / cents(appel.montant_total) : 0;
    rows = buildAppelPostes(appel).map((poste) => ({
      libelle: poste.libelle,
      categorie: poste.categorie,
      montant: Math.round(cents(poste.montant) * ratio) / 100,
    }));
  }

  if (rows.length > 0) {
    const gap = quotePart - rows.reduce((total, row) => total + cents(row.montant), 0);
    if (gap !== 0 && Math.abs(gap) <= rows.length + 1) {
      const last = rows.length - 1;
      rows = rows.map((row, i) => (i === last ? { ...row, montant: (cents(row.montant) + gap) / 100 } : row));
    }
    if (report !== 0) {
      rows = [...rows, { libelle: 'Report du solde antérieur', categorie: 'Régularisation', montant: report / 100 }];
    }
  }

  return rows.filter((row) => Math.abs(row.montant) >= 0.01);
}
