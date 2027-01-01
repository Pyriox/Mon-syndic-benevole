// Année d'exercice (année civile, fuseau Europe/Paris) partagée par les pages annuelles.

export const PREMIERE_ANNEE = 2000;

export type StatutExercice = 'passe' | 'en_cours' | 'previsionnel';

const PARIS_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Date du jour à Paris au format AAAA-MM-JJ. */
export function aujourdhuiParis(now: Date = new Date()): string {
  return PARIS_DATE.format(now);
}

export function anneeCourante(now: Date = new Date()): number {
  return Number(aujourdhuiParis(now).slice(0, 4));
}

/** Année demandée dans l'URL, ou null si absente, mal formée ou hors bornes (jusqu'à N+1). */
export function lireAnnee(valeur: string | string[] | null | undefined, now: Date = new Date()): number | null {
  if (typeof valeur !== 'string' || !/^\d{4}$/.test(valeur)) return null;
  const annee = Number(valeur);
  return annee >= PREMIERE_ANNEE && annee <= anneeCourante(now) + 1 ? annee : null;
}

export function statutExercice(annee: number, now: Date = new Date()): StatutExercice {
  const courante = anneeCourante(now);
  if (annee < courante) return 'passe';
  return annee === courante ? 'en_cours' : 'previsionnel';
}

/** Exercice d'un appel de fonds : celui qui est enregistré, sinon l'année de l'échéance. */
export function exerciceAppel(appel: { exercice?: number | null; date_echeance?: string | null }): number | null {
  if (appel.exercice) return appel.exercice;
  return appel.date_echeance ? Number(appel.date_echeance.slice(0, 4)) : null;
}

/**
 * Exercice visé par une résolution budgétaire : l'année citée dans son titre, sinon
 * celle de l'AG pour une révision (budget en cours), l'année suivante dans les autres cas.
 */
export function exerciceResolution(titre: string, dateAg: string, type?: string | null): number {
  const match = titre.match(/\b(20\d{2})\b/);
  if (match) return Number(match[1]);
  return Number(dateAg.slice(0, 4)) + (type?.startsWith('revision_') ? 0 : 1);
}

/** Des travaux sans année dans le titre se rapportent à l'année de l'AG qui les vote. */
export function exerciceTravaux(titre: string, dateAg: string): number {
  const match = titre.match(/\b(20\d{2})\b/);
  return match ? Number(match[1]) : Number(dateAg.slice(0, 4));
}
