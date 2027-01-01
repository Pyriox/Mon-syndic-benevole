'use client';

import { useSearchParams } from 'next/navigation';
import { lireAnnee } from '@/lib/exercice';

const PAGES_ANNUELLES = new Set(['/dashboard', '/assemblees', '/appels-de-fonds', '/depenses', '/regularisation']);

/** Conserve l'exercice choisi quand on change de page depuis un menu. */
export function useHrefExercice() {
  const annee = lireAnnee(useSearchParams()?.get('annee'));
  return (href: string) => (annee && PAGES_ANNUELLES.has(href) ? `${href}?annee=${annee}` : href);
}
