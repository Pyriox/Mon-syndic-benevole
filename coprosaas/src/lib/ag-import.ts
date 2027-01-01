// ============================================================
// Import des résolutions votées en AG dans les appels de fonds
// ============================================================
import { exerciceResolution } from '@/lib/exercice';

export interface BudgetResolution {
  id: string;
  titre: string;
  type_resolution: string | null;
  budget_postes: {
    libelle: string;
    montant: number;
    categorie?: string | null;
    repartition_type?: 'generale' | 'groupe' | null;
    repartition_cible?: string | null;
  }[] | null;
  fonds_travaux_montant: number | null;
  montant_travaux: number | null;
}

export interface BudgetVote {
  resolutionIds: string[];
  dateAg: string;
  budget: number;
  fondsTravaux: number;
}

/**
 * Dernier budget voté en AG pour un exercice (avec son fonds de travaux), ou null.
 * Les résolutions fournies doivent être approuvées.
 */
export function budgetVotePourExercice(
  ags: { id: string; date_ag: string }[],
  resolutions: (BudgetResolution & { ag_id: string })[],
  annee: number,
): BudgetVote | null {
  const recentes = [...ags].sort((a, b) => b.date_ag.localeCompare(a.date_ag));
  for (const ag of recentes) {
    const votees = resolutions.filter((r) => r.ag_id === ag.id && exerciceResolution(r.titre, ag.date_ag, r.type_resolution) === annee);
    const budgets = votees.filter((r) => r.type_resolution === 'budget_previsionnel' || r.type_resolution === 'revision_budget');
    if (budgets.length === 0) continue;
    const fonds = votees.filter((r) => r.type_resolution === 'fonds_travaux' || r.type_resolution === 'revision_fonds_travaux');
    // Une révision remplace le budget initial.
    const budget = budgets.find((r) => r.type_resolution === 'revision_budget') ?? budgets[0];
    const fondsRetenu = fonds.find((r) => r.type_resolution === 'revision_fonds_travaux') ?? fonds[0];
    return {
      resolutionIds: [...budgets, ...fonds].map((r) => r.id),
      dateAg: ag.date_ag,
      budget: (budget.budget_postes ?? []).reduce((sum, poste) => sum + Math.round(poste.montant * 100), 0) / 100,
      fondsTravaux: fondsRetenu?.fonds_travaux_montant ?? 0,
    };
  }
  return null;
}

export interface EntreeImport {
  budgetLabel: string | null; // non-null quand l'AG donne plusieurs entrées
  resolutions: BudgetResolution[];
  votedDates: string[]; // dates extraites du calendrier_financement voté
}

const LABELS_BUDGET_TYPE: Record<string, string> = {
  budget_previsionnel: 'Budget prévisionnel',
  revision_budget: 'Révision budget',
};

function extractYearFromTitle(titre: string): number | null {
  const m = titre.match(/\b(20\d{2})\b/);
  return m ? parseInt(m[1], 10) : null;
}

/** Regroupe les résolutions approuvées d'une AG ; chaque vote de travaux reste un appel distinct. */
export function grouperResolutionsAg(resolutions: BudgetResolution[]): EntreeImport[] {
  const calendrier = resolutions.find((r) => r.type_resolution === 'calendrier_financement');
  const votedDates = (calendrier?.budget_postes ?? []).map((p) => p.libelle).filter(Boolean);
  const budgets = resolutions.filter((r) => r.type_resolution === 'budget_previsionnel' || r.type_resolution === 'revision_budget');
  const fondsTravaux = resolutions.filter((r) => r.type_resolution === 'fonds_travaux' || r.type_resolution === 'revision_fonds_travaux');
  const courantes = resolutions.filter((r) => r.type_resolution !== 'calendrier_financement' && r.type_resolution !== 'travaux');

  let entrees: EntreeImport[];
  if (budgets.length <= 1) {
    entrees = courantes.length > 0 ? [{ budgetLabel: null, votedDates, resolutions: courantes }] : [];
  } else {
    // Plusieurs budgets : une entrée chacun, avec le fonds travaux de la même année (ou sans année).
    entrees = budgets.map((budget) => {
      const annee = extractYearFromTitle(budget.titre);
      const label = LABELS_BUDGET_TYPE[budget.type_resolution ?? ''] ?? 'Budget';
      return {
        budgetLabel: annee ? `${label} ${annee}` : label,
        votedDates,
        resolutions: [budget, ...fondsTravaux.filter((ft) => [null, annee].includes(extractYearFromTitle(ft.titre)))],
      };
    });
  }

  // Le calendrier voté porte sur le budget : il ne s'applique aux travaux que s'il est seul.
  const travaux = resolutions.filter((r) => r.type_resolution === 'travaux').map((r) => ({
    budgetLabel: r.titre,
    votedDates: entrees.length === 0 ? votedDates : [],
    resolutions: [r],
  }));
  return [...entrees, ...travaux];
}

/**
 * Lignes d'un vote de travaux. Le détail et ses clés de répartition sont repris
 * tant qu'il correspond au montant voté ; sinon le montant voté fait foi.
 */
export function postesTravaux(resolution: BudgetResolution) {
  const details = (resolution.budget_postes ?? []).filter((p) => p.montant > 0);
  const total = details.reduce((s, p) => s + p.montant, 0);
  const montant = resolution.montant_travaux || total;
  if (!montant) return [];

  if (details.length > 0 && Math.abs(total - montant) < 0.01) {
    return details.map((p) => ({
      libelle: p.libelle,
      categorie: p.categorie && p.categorie !== 'autre' ? p.categorie : 'travaux',
      montant: String(p.montant),
      repartition_type: p.repartition_type ?? 'generale',
      repartition_cible: p.repartition_cible ?? null,
    }));
  }

  const cles = new Set(details.map((p) => (p.repartition_type === 'groupe' ? p.repartition_cible ?? '' : '')));
  const cle = cles.size === 1 ? [...cles][0] : '';
  return [{
    libelle: resolution.titre,
    categorie: 'travaux',
    montant: String(montant),
    repartition_type: cle ? 'groupe' as const : 'generale' as const,
    repartition_cible: cle || null,
  }];
}
