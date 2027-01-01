// ============================================================
// Calcul de la régularisation annuelle des charges
// Provisions de l'exercice (hors fonds de travaux) contre dépenses réelles.
// ============================================================
import { parseBudgetPostesFromDescription, type RepartitionLotLike } from '@/lib/utils';
import { isFondsTravauxPoste } from '@/lib/appel-repartition';
import { computeExpensePartsByOwner, type DepenseRepartissable, type RepartitionDepenseRow } from '@/lib/depense-repartition';
import { exerciceAppel } from '@/lib/exercice';

export interface AppelRegularisable {
  id: string;
  statut: string | null;
  exercice?: number | null;
  date_echeance: string;
  type_appel?: string | null;
  montant_total: number;
  montant_fonds_travaux?: number | null;
  description?: string | null;
}

export interface LigneAppelRegularisable {
  appel_de_fonds_id: string;
  coproprietaire_id: string | null;
  montant_du: number;
  regularisation_ajustement?: number | null;
  part_fonds_travaux?: number | null;
}

export interface DonneesRegularisation {
  coproprietaires: { id: string }[];
  lots: RepartitionLotLike[];
  appels: AppelRegularisable[];
  lignesAppels: LigneAppelRegularisable[];
  depenses: (DepenseRepartissable & { categorie?: string | null })[];
  repartitions: RepartitionDepenseRow[];
}

export interface MontantsRegularisation {
  coproprietaire_id: string;
  montant_appele: number;
  montant_reel: number;
}

export const STATUTS_APPEL_EMIS = ['publie', 'confirme'];

const cents = (value: number | null | undefined) => Math.round((Number(value) || 0) * 100);

function ratioFondsTravaux(appel: AppelRegularisable): number {
  const postes = parseBudgetPostesFromDescription(appel.description)
    .filter(isFondsTravauxPoste)
    .reduce((sum, poste) => sum + cents(poste.montant), 0);
  const fondsTravaux = Math.max(cents(appel.montant_fonds_travaux), postes);
  const total = cents(appel.montant_total);
  return total > 0 ? Math.min(fondsTravaux / total, 1) : 0;
}

/** Provision de charges d'une ligne, en centimes : sans report antérieur ni fonds de travaux. */
function provisionLigne(ligne: LigneAppelRegularisable, appel: AppelRegularisable): number {
  if (appel.type_appel === 'fonds_travaux') return 0;
  const report = cents(ligne.regularisation_ajustement);
  const quotePart = cents(ligne.montant_du) - report;
  // Quand un avoir a couvert une partie de la ligne, part_fonds_travaux est réduite d'autant : prorata.
  const fondsTravaux = ligne.part_fonds_travaux != null && report >= 0
    ? Math.min(Math.max(cents(ligne.part_fonds_travaux), 0), quotePart)
    : Math.round(quotePart * ratioFondsTravaux(appel));
  return quotePart - fondsTravaux;
}

export function calculerMontantsRegularisation(
  donnees: DonneesRegularisation,
  annee: number,
): MontantsRegularisation[] {
  const appels = new Map(
    donnees.appels
      .filter((appel) => STATUTS_APPEL_EMIS.includes(appel.statut ?? '') && exerciceAppel(appel) === annee)
      .map((appel) => [appel.id, appel]),
  );

  const appele: Record<string, number> = {};
  for (const ligne of donnees.lignesAppels) {
    const appel = appels.get(ligne.appel_de_fonds_id);
    if (!appel || !ligne.coproprietaire_id) continue;
    appele[ligne.coproprietaire_id] = (appele[ligne.coproprietaire_id] ?? 0) + provisionLigne(ligne, appel);
  }

  // Le fonds de travaux est une épargne : ni ses cotisations ni ses versements ne sont des charges.
  const reel = computeExpensePartsByOwner(
    donnees.depenses.filter((depense) => depense.categorie !== 'fonds_travaux_alur'),
    donnees.lots,
    donnees.repartitions,
  );

  return donnees.coproprietaires.map(({ id }) => ({
    coproprietaire_id: id,
    montant_appele: (appele[id] ?? 0) / 100,
    montant_reel: cents(reel[id]) / 100,
  }));
}

/** Vrai si les lignes enregistrées ne correspondent plus aux appels, dépenses et lots actuels. */
export function calculPerime(enregistrees: MontantsRegularisation[], actuels: MontantsRegularisation[]): boolean {
  const saved = new Map(enregistrees.map((ligne) => [ligne.coproprietaire_id, ligne]));
  return actuels.some((actuel) => {
    const ligne = saved.get(actuel.coproprietaire_id);
    return cents(ligne?.montant_appele) !== cents(actuel.montant_appele)
      || cents(ligne?.montant_reel) !== cents(actuel.montant_reel);
  });
}

/** Aucune provision, dépense ni reprise : il n'y a rien à clôturer. */
export function regularisationVide(
  lignes: { montant_appele: number; montant_reel: number; solde_reprise?: number | null }[],
): boolean {
  return lignes.every((l) => !cents(l.montant_appele) && !cents(l.montant_reel) && !cents(l.solde_reprise));
}
