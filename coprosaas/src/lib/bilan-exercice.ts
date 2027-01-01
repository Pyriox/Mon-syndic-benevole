// Bilan d'un exercice : budget voté en AG, appels émis, encaissements et dépenses.
// Fonctions pures, partagées par le tableau de bord et l'export PDF.
import {
  anneeCourante,
  aujourdhuiParis,
  exerciceAppel,
  exerciceResolution,
  statutExercice,
  type StatutExercice,
} from '@/lib/exercice';

export interface AppelBrut {
  id: string;
  titre: string;
  statut: string | null;
  type_appel: string | null;
  montant_total: number | null;
  montant_fonds_travaux?: number | null;
  date_echeance: string | null;
  emailed_at?: string | null;
  exercice?: number | null;
}

export interface LigneBrute {
  appel_de_fonds_id: string;
  coproprietaire_id: string | null;
  montant_du: number | null;
  paye: boolean | null;
}

export interface DepenseBrute {
  id: string;
  titre: string;
  montant: number | null;
  date_depense: string;
  categorie: string | null;
}

export interface AgBrute {
  id: string;
  titre: string;
  date_ag: string;
  statut: string;
  pv_envoye_le?: string | null;
}

export interface PosteVote {
  libelle: string;
  montant: number;
  categorie?: string | null;
}

export interface ResolutionBrute {
  id: string;
  ag_id: string;
  titre: string;
  statut: string | null;
  type_resolution: string | null;
  budget_postes: PosteVote[] | null;
  fonds_travaux_montant: number | null;
  montant_travaux: number | null;
}

export interface DonneesExercice {
  appels: AppelBrut[];
  lignes: LigneBrute[];
  depenses: DepenseBrute[];
  ags: AgBrute[];
  resolutions: ResolutionBrute[];
}

export interface EcheanceVotee {
  date: string;
  statut: 'a_creer' | 'brouillon' | 'publie';
  appelId: string | null;
  titre: string | null;
}

export interface BilanExercice {
  annee: number;
  statut: StatutExercice;
  budget: {
    /** null = aucun budget voté trouvé pour l'exercice. */
    charges: number | null;
    fondsTravaux: number | null;
    travaux: number;
    postes: PosteVote[];
    ag: { id: string; titre: string } | null;
  };
  appele: {
    total: number;
    charges: number;
    fondsTravaux: number;
    travaux: number;
    nbAppels: number;
    nbBrouillons: number;
    montantBrouillons: number;
  };
  encaisse: number;
  resteAEncaisser: number;
  depense: {
    total: number;
    courantes: number;
    travaux: number;
    nb: number;
    parCategorie: Array<{ categorie: string; montant: number }>;
    recentes: Array<{ id: string; titre: string; montant: number; date_depense: string; categorie: string }>;
  };
  /** Voté / dépensé par catégorie ; null si les postes votés ne sont pas catégorisés. */
  comparaison: Array<{ categorie: string; vote: number; depense: number }> | null;
  /** Charges et travaux appelés (hors fonds de travaux) moins les dépenses. */
  ecartAppelDepense: number;
  /** Évolution des dépenses sur la même période de l'année précédente. */
  tendance: { pct: number; anneeReference: number } | null;
  echeances: EcheanceVotee[];
}

const STATUTS_EMIS = new Set(['publie', 'confirme']);
// Un appel couvre une échéance votée s'il tombe à moins de 20 jours de la date prévue.
const TOLERANCE_ECHEANCE_JOURS = 20;

export const arrondi = (montant: number) => Math.round(montant * 100) / 100;
const somme = <T>(liste: T[], valeur: (element: T) => number | null | undefined) =>
  arrondi(liste.reduce((total, element) => total + (valeur(element) ?? 0), 0));
const joursEntre = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

export function estAppelEmis(appel: Pick<AppelBrut, 'statut'>): boolean {
  return STATUTS_EMIS.has(appel.statut ?? '');
}

function partFondsTravaux(appel: AppelBrut): number {
  return appel.type_appel === 'fonds_travaux' ? appel.montant_total ?? 0 : appel.montant_fonds_travaux ?? 0;
}

/** Résolutions approuvées, de l'AG la plus récente à la plus ancienne. */
function resolutionsApprouvees({ ags, resolutions }: Pick<DonneesExercice, 'ags' | 'resolutions'>) {
  const parId = new Map(ags.map((ag) => [ag.id, ag]));
  return resolutions
    .filter((resolution) => resolution.statut === 'approuvee' && parId.has(resolution.ag_id))
    .map((resolution) => ({ ...resolution, ag: parId.get(resolution.ag_id)! }))
    .sort((a, b) => b.ag.date_ag.localeCompare(a.ag.date_ag));
}

export function budgetVote(donnees: Pick<DonneesExercice, 'ags' | 'resolutions'>, annee: number) {
  const approuvees = resolutionsApprouvees(donnees);
  const pourAnnee = approuvees.filter((r) => exerciceResolution(r.titre, r.ag.date_ag) === annee);

  // La résolution la plus récente remplace les précédentes (révision du budget).
  const budget = pourAnnee.find(
    (r) => (r.type_resolution === 'budget_previsionnel' || r.type_resolution === 'revision_budget')
      && (r.budget_postes ?? []).some((p) => p.montant > 0),
  );
  const fonds = pourAnnee.find(
    (r) => (r.type_resolution === 'fonds_travaux' || r.type_resolution === 'revision_fonds_travaux')
      && (r.fonds_travaux_montant ?? 0) > 0,
  );
  const calendrier = pourAnnee.find((r) => r.type_resolution === 'calendrier_financement');
  // Des travaux sans année dans le titre se rapportent à l'année de l'AG qui les vote.
  const travaux = approuvees.filter((r) => {
    if (r.type_resolution !== 'travaux') return false;
    const titre = r.titre.match(/\b(20\d{2})\b/);
    return (titre ? Number(titre[1]) : Number(r.ag.date_ag.slice(0, 4))) === annee;
  });

  const source = budget ?? fonds ?? calendrier;
  const postes = (budget?.budget_postes ?? []).filter((p) => p.montant > 0);

  return {
    charges: budget ? somme(postes, (p) => p.montant) : null,
    fondsTravaux: fonds?.fonds_travaux_montant ?? null,
    travaux: somme(travaux, (r) => r.montant_travaux || somme(r.budget_postes ?? [], (p) => p.montant)),
    postes,
    ag: source ? { id: source.ag.id, titre: source.ag.titre } : null,
    dates: [...new Set((calendrier?.budget_postes ?? []).map((p) => p.libelle).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort(),
  };
}

function rapprocherEcheances(dates: string[], appels: AppelBrut[]): EcheanceVotee[] {
  const disponibles = appels.filter(
    (a) => a.statut !== 'annulee' && a.date_echeance && a.type_appel !== 'travaux',
  );
  return dates.map((date) => {
    const candidats = disponibles
      .map((appel, index) => ({ appel, index, ecart: Math.abs(joursEntre(date, appel.date_echeance!)) }))
      .filter((c) => c.ecart <= TOLERANCE_ECHEANCE_JOURS)
      .sort((a, b) => a.ecart - b.ecart);
    if (candidats.length === 0) return { date, statut: 'a_creer', appelId: null, titre: null };
    const { appel, index } = candidats[0];
    disponibles.splice(index, 1);
    return { date, statut: estAppelEmis(appel) ? 'publie' : 'brouillon', appelId: appel.id, titre: appel.titre };
  });
}

export function construireBilan(donnees: DonneesExercice, annee: number, maintenant: Date = new Date()): BilanExercice {
  const vote = budgetVote(donnees, annee);
  const appelsExercice = donnees.appels.filter((appel) => exerciceAppel(appel) === annee);
  const emis = appelsExercice.filter(estAppelEmis);
  const brouillons = appelsExercice.filter((a) => a.statut === 'brouillon');

  const idsEmis = new Set(emis.map((a) => a.id));
  const lignes = donnees.lignes.filter((l) => idsEmis.has(l.appel_de_fonds_id) && (l.montant_du ?? 0) > 0);

  const total = somme(emis, (a) => a.montant_total);
  const fondsTravaux = somme(emis, partFondsTravaux);
  const travaux = somme(
    emis.filter((a) => a.type_appel === 'travaux'),
    (a) => (a.montant_total ?? 0) - partFondsTravaux(a),
  );

  const depensesDe = (an: number, jusquau = `${an}-12-31`) =>
    donnees.depenses.filter((d) => d.date_depense >= `${an}-01-01` && d.date_depense.slice(0, 10) <= jusquau);
  const depenses = depensesDe(annee);
  const parCategorie = new Map<string, number>();
  for (const depense of depenses) {
    const categorie = depense.categorie ?? 'autre';
    parCategorie.set(categorie, arrondi((parCategorie.get(categorie) ?? 0) + (depense.montant ?? 0)));
  }
  const totalDepense = somme(depenses, (d) => d.montant);
  const depenseTravaux = parCategorie.get('travaux') ?? 0;

  let comparaison: BilanExercice['comparaison'] = null;
  if (vote.postes.some((p) => p.categorie && p.categorie !== 'autre')) {
    const votes = new Map<string, number>();
    for (const poste of vote.postes) {
      const categorie = poste.categorie || 'autre';
      votes.set(categorie, arrondi((votes.get(categorie) ?? 0) + poste.montant));
    }
    comparaison = [...new Set([...votes.keys(), ...parCategorie.keys()])]
      .filter((categorie) => categorie !== 'travaux' || votes.has('travaux'))
      .map((categorie) => ({ categorie, vote: votes.get(categorie) ?? 0, depense: parCategorie.get(categorie) ?? 0 }))
      .sort((a, b) => b.vote - a.vote || b.depense - a.depense);
  }

  const statut = statutExercice(annee, maintenant);
  let tendance: BilanExercice['tendance'] = null;
  if (statut !== 'previsionnel') {
    const jour = aujourdhuiParis(maintenant);
    const enCours = annee === anneeCourante(maintenant);
    const reference = somme(depensesDe(annee - 1, enCours ? `${annee - 1}${jour.slice(4)}` : undefined), (d) => d.montant);
    if (reference > 0) {
      tendance = { pct: Math.round(((totalDepense - reference) / reference) * 100), anneeReference: annee - 1 };
    }
  }

  return {
    annee,
    statut,
    budget: {
      charges: vote.charges,
      fondsTravaux: vote.fondsTravaux,
      travaux: vote.travaux,
      postes: vote.postes,
      ag: vote.ag,
    },
    appele: {
      total,
      charges: arrondi(total - fondsTravaux - travaux),
      fondsTravaux,
      travaux,
      nbAppels: emis.length,
      nbBrouillons: brouillons.length,
      montantBrouillons: somme(brouillons, (a) => a.montant_total),
    },
    encaisse: somme(lignes.filter((l) => l.paye), (l) => l.montant_du),
    resteAEncaisser: somme(lignes.filter((l) => !l.paye), (l) => l.montant_du),
    depense: {
      total: totalDepense,
      courantes: arrondi(totalDepense - depenseTravaux),
      travaux: depenseTravaux,
      nb: depenses.length,
      parCategorie: [...parCategorie]
        .map(([categorie, montant]) => ({ categorie, montant }))
        .sort((a, b) => b.montant - a.montant),
      recentes: [...depenses]
        .sort((a, b) => b.date_depense.localeCompare(a.date_depense))
        .slice(0, 5)
        .map((d) => ({ id: d.id, titre: d.titre, montant: d.montant ?? 0, date_depense: d.date_depense, categorie: d.categorie ?? 'autre' })),
    },
    comparaison,
    ecartAppelDepense: arrondi(total - fondsTravaux - totalDepense),
    tendance,
    echeances: rapprocherEcheances(vote.dates, donnees.appels),
  };
}

/** Échéances votées à moins de 30 jours (ou dépassées depuis moins de 90 jours) sans appel créé. */
export function echeancesACreer(donnees: DonneesExercice, maintenant: Date = new Date()) {
  const jour = aujourdhuiParis(maintenant);
  const annee = anneeCourante(maintenant);
  return [annee, annee + 1].flatMap((an) =>
    rapprocherEcheances(budgetVote(donnees, an).dates, donnees.appels)
      .filter((e) => e.statut === 'a_creer' && joursEntre(jour, e.date) <= 30 && joursEntre(jour, e.date) >= -90)
      .map((e) => ({ date: e.date, annee: an, jours: joursEntre(jour, e.date) })),
  );
}

export interface LigneSynthese {
  libelle: string;
  vote: number | null;
  appele: number;
  /** null : le fonds de travaux n'est pas une dépense, il est mis en réserve. */
  depense: number | null;
}

/** Tableau « voté / appelé / dépensé » : chaque colonne s'additionne jusqu'au total. */
export function syntheseBilan({ budget, appele, depense }: BilanExercice): { lignes: LigneSynthese[]; total: LigneSynthese } {
  const lignes: LigneSynthese[] = [
    { libelle: 'Charges courantes', vote: budget.charges, appele: appele.charges, depense: depense.courantes },
    { libelle: 'Travaux', vote: budget.travaux || null, appele: appele.travaux, depense: depense.travaux },
    { libelle: 'Fonds de travaux', vote: budget.fondsTravaux, appele: appele.fondsTravaux, depense: null },
  ].filter((l, index) => index === 0 || Boolean(l.vote || l.appele || l.depense));
  const votes = lignes.map((l) => l.vote).filter((v): v is number => v !== null);
  return {
    lignes,
    total: {
      libelle: 'Total',
      vote: votes.length > 0 ? arrondi(votes.reduce((s, v) => s + v, 0)) : null,
      appele: appele.total,
      depense: depense.total,
    },
  };
}

/** Brouillons à signaler : échéance dans les 30 jours, dépassée, ou non renseignée. */
export function brouillonsAPublier(appels: AppelBrut[], maintenant: Date = new Date()): AppelBrut[] {
  const jour = aujourdhuiParis(maintenant);
  return appels
    .filter((a) => a.statut === 'brouillon' && (!a.date_echeance || joursEntre(jour, a.date_echeance) <= 30))
    .sort((a, b) => (a.date_echeance ?? '').localeCompare(b.date_echeance ?? ''));
}

/** Première année disposant de données, pour borner le sélecteur d'exercice. */
export function premiereAnneeDisponible(donnees: DonneesExercice, maintenant: Date = new Date()): number {
  const annees = [
    ...donnees.appels.map(exerciceAppel),
    ...donnees.depenses.map((d) => Number(d.date_depense.slice(0, 4))),
    ...donnees.ags.map((ag) => Number(ag.date_ag.slice(0, 4))),
  ].filter((annee): annee is number => Boolean(annee));
  return Math.min(anneeCourante(maintenant), ...annees);
}
