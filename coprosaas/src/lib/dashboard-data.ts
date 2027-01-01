import { estEnRetard } from '@/lib/appel-repartition';

type DashboardUnpaidLineRow = {
  id: string;
  coproprietaire_id: string | null;
  montant_du: number | null;
  paye: boolean | null;
  date_echeance: string | null;
  appel_statut?: string | null;
};

const DASHBOARD_UNPAID_ACTIVE_STATUSES = new Set(['publie', 'confirme']);

/** Même règle que la page des appels : ligne due, non payée, au-delà du délai de grâce. */
export function estLigneImpayee(
  ligne: Pick<DashboardUnpaidLineRow, 'montant_du' | 'paye' | 'date_echeance' | 'appel_statut'>,
  today: string,
) {
  if (ligne.appel_statut != null && !DASHBOARD_UNPAID_ACTIVE_STATUSES.has(ligne.appel_statut)) return false;
  if (ligne.paye || (ligne.montant_du ?? 0) <= 0 || !ligne.date_echeance) return false;
  return estEnRetard(ligne.date_echeance, today);
}

export function buildDashboardUnpaidSnapshot({
  lignes,
  today = new Date().toISOString().split('T')[0],
}: {
  lignes: DashboardUnpaidLineRow[] | null | undefined;
  today?: string;
}) {
  const overdueLines = (lignes ?? []).filter((ligne) => estLigneImpayee(ligne, today));

  const totalMontantImpaye = Math.round(overdueLines.reduce((sum, ligne) => sum + (ligne.montant_du ?? 0), 0) * 100) / 100;
  const nbImpayes = new Set(
    overdueLines
      .map((ligne) => ligne.coproprietaire_id)
      .filter((coproprietaireId): coproprietaireId is string => Boolean(coproprietaireId)),
  ).size;

  return {
    totalMontantImpaye,
    nbImpayes,
    nbLignesImpayees: overdueLines.length,
  };
}
