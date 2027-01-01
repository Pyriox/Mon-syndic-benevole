type DashboardUnpaidLineRow = {
  id: string;
  coproprietaire_id: string | null;
  montant_du: number | null;
  paye: boolean | null;
  date_echeance: string | null;
  appel_statut?: string | null;
};

const DASHBOARD_UNPAID_ACTIVE_STATUSES = new Set(['publie', 'confirme']);

function isDashboardUnpaidActiveStatus(statut: string | null | undefined) {
  return statut == null || DASHBOARD_UNPAID_ACTIVE_STATUSES.has(statut);
}

export function buildDashboardUnpaidSnapshot({
  lignes,
  today = new Date().toISOString().split('T')[0],
}: {
  lignes: DashboardUnpaidLineRow[] | null | undefined;
  today?: string;
}) {
  const overdueLines = (lignes ?? []).filter((ligne) => {
    if (!isDashboardUnpaidActiveStatus(ligne.appel_statut)) return false;
    if (ligne.paye) return false;
    if ((ligne.montant_du ?? 0) <= 0) return false;
    if (!ligne.date_echeance) return false;
    return ligne.date_echeance < today;
  });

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
