// ============================================================
// Répartition des dépenses (page Dépenses, saisie et régularisation)
// ============================================================
import {
  filterLotsByRepartitionScope,
  getLotTantiemesForRepartitionScope,
  repartirMontant,
  type RepartitionLotLike,
} from '@/lib/utils';

export interface DepenseRepartissable {
  id: string;
  montant: number;
  repartition_type?: 'generale' | 'groupe' | null;
  repartition_cible?: string | null;
}

export interface RepartitionDepenseRow {
  depense_id: string;
  coproprietaire_id: string | null;
  montant_du: number | null;
}

const cents = (value: number | null | undefined) => Math.round((Number(value) || 0) * 100);

/** Quote-part de chaque lot attribué, selon la clé de la dépense. */
export function repartirDepenseParLot(
  depense: Omit<DepenseRepartissable, 'id'>,
  lots: RepartitionLotLike[],
): { lot_id: string; coproprietaire_id: string; montant: number }[] {
  const scoped = filterLotsByRepartitionScope(lots, depense.repartition_type, depense.repartition_cible)
    .map((lot) => ({
      lot_id: lot.id,
      coproprietaire_id: lot.coproprietaire_id as string,
      tantiemes: getLotTantiemesForRepartitionScope(lot, depense.repartition_type, depense.repartition_cible),
    }))
    .filter((lot) => lot.tantiemes > 0);

  return repartirMontant(depense.montant, scoped)
    .map(({ lot_id, coproprietaire_id, montant }) => ({ lot_id, coproprietaire_id, montant }));
}

/** Vrai si les lignes enregistrées couvrent exactement le montant de la dépense. */
export function repartitionCouvre(depense: { montant: number }, rows: RepartitionDepenseRow[]): boolean {
  const owned = rows.filter((row) => row.coproprietaire_id);
  return owned.length > 0 && Math.abs(owned.reduce((sum, row) => sum + cents(row.montant_du), 0) - cents(depense.montant)) <= 1;
}

/**
 * Quote-part par copropriétaire, dépense par dépense : la répartition enregistrée
 * si elle couvre le montant, sinon un calcul selon la clé de la dépense.
 */
export function computeExpensePartsByOwner(
  depenses: DepenseRepartissable[],
  lots: RepartitionLotLike[],
  repartitions: RepartitionDepenseRow[],
): Record<string, number> {
  const byDepense = new Map<string, RepartitionDepenseRow[]>();
  for (const row of repartitions) {
    const rows = byDepense.get(row.depense_id);
    if (rows) rows.push(row);
    else byDepense.set(row.depense_id, [row]);
  }

  const totals: Record<string, number> = {};
  const add = (owner: string, amount: number | null) => {
    totals[owner] = (cents(totals[owner]) + cents(amount)) / 100;
  };

  for (const depense of depenses) {
    const rows = byDepense.get(depense.id) ?? [];
    if (repartitionCouvre(depense, rows)) {
      for (const row of rows) if (row.coproprietaire_id) add(row.coproprietaire_id, row.montant_du);
    } else {
      for (const part of repartirDepenseParLot(depense, lots)) add(part.coproprietaire_id, part.montant);
    }
  }

  return totals;
}
