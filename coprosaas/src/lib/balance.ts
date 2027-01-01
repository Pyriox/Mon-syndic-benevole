// Convention unique des soldes copropriétaires, identique à la base :
// positif = somme due par le copropriétaire, négatif = avoir en sa faveur.
import { formatEuros } from '@/lib/utils';

export type SensSolde = 'du' | 'avoir';

export function sensDuSolde(solde: number | null | undefined): SensSolde | 'solde' {
  const valeur = solde ?? 0;
  if (Math.abs(valeur) < 0.005) return 'solde';
  return valeur > 0 ? 'du' : 'avoir';
}

/** « Doit 12,00 € », « Avoir 12,00 € » ou « À jour ». */
export function libelleSolde(solde: number | null | undefined): string {
  const sens = sensDuSolde(solde);
  if (sens === 'solde') return 'À jour';
  return `${sens === 'du' ? 'Doit' : 'Avoir'} ${formatEuros(Math.abs(solde ?? 0))}`;
}

/** Convertit une saisie (montant sans signe + sens) en solde signé. */
export function soldeDepuisSaisie(montant: number, sens: SensSolde): number {
  const absolu = Math.round(Math.abs(montant || 0) * 100) / 100;
  if (absolu === 0) return 0;
  return sens === 'du' ? absolu : -absolu;
}
