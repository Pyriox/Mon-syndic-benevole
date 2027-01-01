// ============================================================
// Règles de vote en assemblée générale (loi du 10 juillet 1965)
// Source unique pour l'interface, le serveur et le procès-verbal.
// ============================================================

export type VoteValue = 'pour' | 'contre' | 'abstention';
export type Majorite = 'article_24' | 'article_25' | 'article_26' | 'unanimite';
export type PresenceStatut = 'present' | 'represente' | 'correspondance' | 'absent';

export const MAJORITE_LABELS: Record<Majorite, string> = {
  article_24: 'Art. 24 - majorité des voix exprimées',
  article_25: 'Art. 25 - majorité des voix de tous les copropriétaires',
  article_26: 'Art. 26 - majorité des membres représentant les deux tiers des voix',
  unanimite: 'Unanimité des voix de tous les copropriétaires',
};

export function toMajorite(value: string | null | undefined): Majorite {
  return value === 'article_25' || value === 'article_26' || value === 'unanimite' ? value : 'article_24';
}

export interface PresenceLike {
  coproprietaire_id: string;
  statut: string;
  represente_par_id?: string | null;
  represente_par_nom?: string | null;
}

export const isVotant = (presence: { statut: string }) => presence.statut !== 'absent';

export interface VotingContext {
  /** Voix de chaque copropriétaire, réduction de l'article 22 comprise. */
  voix: Record<string, number>;
  totalVoix: number;
  nbMembres: number;
}

/**
 * Article 22 : un copropriétaire détenant plus de la moitié des voix voit les
 * siennes ramenées à la somme des voix des autres.
 */
export function buildVotingContext(lots: { coproprietaire_id: string | null; tantiemes: number | null }[]): VotingContext {
  const voix: Record<string, number> = {};
  let totalVoix = 0;
  for (const lot of lots) {
    const tantiemes = Number(lot.tantiemes ?? 0);
    totalVoix += tantiemes;
    if (lot.coproprietaire_id) voix[lot.coproprietaire_id] = (voix[lot.coproprietaire_id] ?? 0) + tantiemes;
  }
  const nbMembres = Object.keys(voix).length;
  for (const [id, own] of Object.entries(voix)) {
    if (own > totalVoix - own && totalVoix > own) {
      voix[id] = totalVoix - own;
      totalVoix = 2 * (totalVoix - own);
    }
  }
  return { voix, totalVoix, nbMembres };
}

export interface Decompte {
  pour: number;
  contre: number;
  abstention: number;
  nbPour: number;
  nbContre: number;
  nbAbstention: number;
}

export function decompter(votes: Record<string, VoteValue>, context: VotingContext): Decompte {
  const result: Decompte = { pour: 0, contre: 0, abstention: 0, nbPour: 0, nbContre: 0, nbAbstention: 0 };
  for (const [id, vote] of Object.entries(votes)) {
    // Un participant sans lot n'est pas membre du syndicat : ni voix, ni tête.
    if (!(id in context.voix)) continue;
    result[vote] += context.voix[id];
    if (vote === 'pour') result.nbPour += 1;
    else if (vote === 'contre') result.nbContre += 1;
    else result.nbAbstention += 1;
  }
  return result;
}

/** Résultat d'un tour, et majorité du second vote immédiat quand la loi l'impose. */
export function evaluerTour(majorite: Majorite, d: Decompte, context: VotingContext): { adopte: boolean; secondVote: Majorite | null } {
  if (majorite === 'article_24') return { adopte: d.pour > d.contre, secondVote: null };

  if (majorite === 'unanimite') {
    // Tous les copropriétaires, absents compris ; un lot sans copropriétaire connu l'empêche.
    const adopte = context.nbMembres > 0 && d.nbPour === context.nbMembres && d.pour >= context.totalVoix - 1e-6;
    return { adopte, secondVote: null };
  }

  const tiers = context.totalVoix > 0 && d.pour * 3 >= context.totalVoix;
  if (majorite === 'article_25') {
    const adopte = d.pour * 2 > context.totalVoix;
    return { adopte, secondVote: !adopte && tiers ? 'article_24' : null };
  }

  const adopte = context.totalVoix > 0 && d.nbPour * 2 > context.nbMembres && d.pour * 3 >= context.totalVoix * 2;
  const nbVotants = d.nbPour + d.nbContre + d.nbAbstention;
  return { adopte, secondVote: !adopte && tiers && d.nbPour * 2 >= nbVotants ? 'article_25' : null };
}

export type Decision =
  | { secondVoteRequis: Majorite }
  | { statut: 'approuvee' | 'refusee'; tours: { majorite: Majorite; decompte: Decompte; adopte: boolean; votes: Record<string, VoteValue> }[] };

/**
 * Articles 25-1 et 26-1 : le second vote n'est pris en compte que si le premier
 * remplit les conditions ; il est alors obligatoire.
 */
export function decider(
  majorite: Majorite,
  votes: Record<string, VoteValue>,
  secondVotes: Record<string, VoteValue> | null,
  context: VotingContext,
): Decision {
  const premier = decompter(votes, context);
  const tour1 = evaluerTour(majorite, premier, context);
  const tours = [{ majorite, decompte: premier, adopte: tour1.adopte, votes }];
  if (!tour1.secondVote) return { statut: tour1.adopte ? 'approuvee' : 'refusee', tours };
  if (!secondVotes) return { secondVoteRequis: tour1.secondVote };

  const second = decompter(secondVotes, context);
  const { adopte } = evaluerTour(tour1.secondVote, second, context);
  tours.push({ majorite: tour1.secondVote, decompte: second, adopte, votes: secondVotes });
  return { statut: adopte ? 'approuvee' : 'refusee', tours };
}

/** Résultat figé au moment du vote : c'est lui que reprend le procès-verbal. */
export interface ResultatVote {
  totalVoix: number;
  nbMembres: number;
  tours: {
    majorite: Majorite;
    adopte: boolean;
    decompte: Decompte;
    votants: { id: string; nom: string; vote: VoteValue; voix: number }[];
  }[];
  /** Projet soumis au vote par correspondance, conservé quand il a été amendé. */
  projet?: ProjetResolution;
  /** Votants « pour » par correspondance devenus défaillants du fait de l'amendement. */
  assimiles?: { id: string; nom: string; voix: number }[];
}

export interface ProjetResolution {
  budget_postes: { libelle: string; montant: number; repartition_type?: string | null; repartition_cible?: string | null }[] | null;
  fonds_travaux_montant: number | null;
}

function signature(projet: ProjetResolution): string {
  const postes = (projet.budget_postes ?? [])
    .map((p) => [
      p.libelle.trim(),
      Math.round(Number(p.montant) * 100),
      p.repartition_type === 'groupe' ? p.repartition_cible ?? '' : '',
    ].join('\u0000'))
    .sort();
  const fonds = projet.fonds_travaux_montant;
  return JSON.stringify([postes, fonds == null ? null : Math.round(Number(fonds) * 100)]);
}

/** La catégorie comptable d'un poste ne change pas la résolution soumise au vote. */
export const estAmendee = (projet: ProjetResolution, vote: ProjetResolution) => signature(projet) !== signature(vote);

/**
 * Article 17-1 A : si la résolution est amendée en séance, le votant par
 * correspondance favorable est assimilé à un défaillant.
 */
export function assimilerDefaillants(
  votes: Record<string, VoteValue>,
  presences: PresenceLike[],
): { votes: Record<string, VoteValue>; assimiles: string[] } {
  const correspondance = new Set(presences.filter((p) => p.statut === 'correspondance').map((p) => p.coproprietaire_id));
  const assimiles = Object.keys(votes).filter((id) => correspondance.has(id) && votes[id] === 'pour');
  return {
    votes: Object.fromEntries(Object.entries(votes).filter(([id]) => !assimiles.includes(id))),
    assimiles,
  };
}

export function figerResultat(
  decision: Extract<Decision, { statut: string }>,
  context: VotingContext,
  noms: Record<string, string>,
): ResultatVote {
  return {
    totalVoix: context.totalVoix,
    nbMembres: context.nbMembres,
    tours: decision.tours.map((tour) => ({
      majorite: tour.majorite,
      adopte: tour.adopte,
      decompte: tour.decompte,
      votants: Object.entries(tour.votes).map(([id, vote]) => ({ id, nom: noms[id] ?? '?', vote, voix: context.voix[id] ?? 0 })),
    })),
  };
}

export const normaliserNom = (nom: string) => nom.trim().replace(/\s+/g, ' ').toLocaleLowerCase('fr-FR');

/**
 * Contrôle la feuille de présence : mandataires désignés, et article 22 (le
 * syndic ne reçoit pas de pouvoir ; au-delà de trois pouvoirs, le total des voix
 * du mandataire et de ses mandants ne doit pas dépasser 10 %).
 */
export function verifierPouvoirs(
  presences: PresenceLike[],
  context: VotingContext,
  syndicCoproprietaireId: string | null,
): string | null {
  const statutById = new Map(presences.map((p) => [p.coproprietaire_id, p.statut]));
  const mandants = new Map<string, { nb: number; voix: number; mandataireId: string | null }>();

  for (const presence of presences) {
    if (presence.statut !== 'represente') continue;
    const mandataireId = presence.represente_par_id || null;
    const externe = normaliserNom(presence.represente_par_nom ?? '');
    if (!mandataireId && !externe) return 'Indiquez le mandataire de chaque copropriétaire représenté.';
    if (mandataireId) {
      if (mandataireId === presence.coproprietaire_id) return 'Un copropriétaire ne peut pas être son propre mandataire.';
      if (mandataireId === syndicCoproprietaireId) return 'Le syndic ne peut pas recevoir de pouvoir (article 22).';
      if (statutById.get(mandataireId) !== 'present') return 'Un mandataire copropriétaire doit être présent.';
    }
    const key = mandataireId ?? `externe:${externe}`;
    const entry = mandants.get(key) ?? { nb: 0, voix: 0, mandataireId };
    entry.nb += 1;
    entry.voix += context.voix[presence.coproprietaire_id] ?? 0;
    mandants.set(key, entry);
  }

  for (const { nb, voix, mandataireId } of mandants.values()) {
    const total = voix + (mandataireId ? context.voix[mandataireId] ?? 0 : 0);
    if (nb > 3 && total > context.totalVoix * 0.1) {
      return 'Un mandataire ne peut recevoir plus de trois pouvoirs si ses voix et celles de ses mandants dépassent 10 % (article 22).';
    }
  }
  return null;
}

/** Écart en jours entre deux dates (au format AAAA-MM-JJ). */
export function joursAvantAg(dateAg: string, today: string): number {
  return Math.round((Date.parse(dateAg.slice(0, 10)) - Date.parse(today)) / 86_400_000);
}

/** Jours francs : ni le jour de la notification ni celui de l'assemblée ne comptent. */
export function joursFrancsAvantAg(dateAg: string, notification: string): number {
  return joursAvantAg(dateAg, notification) - 1;
}

export const DELAI_CONVOCATION_JOURS = 21;

export const RAPPEL_CONTESTATION = 'Article 42, alinéa 2, de la loi du 10 juillet 1965 : les actions en contestation des décisions des assemblées générales doivent, à peine de déchéance, être introduites par les copropriétaires opposants ou défaillants dans un délai de deux mois à compter de la notification du procès-verbal.';
