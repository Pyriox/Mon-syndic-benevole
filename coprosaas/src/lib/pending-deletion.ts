// Suppression de compte différée. L'état est porté par `app_metadata` : seul le serveur peut le
// modifier, et il figure dans le jeton, ce qui permet au proxy de le lire sans requête.

/** Sous le délai d'un mois de l'article 12.3 du RGPD. */
export const ACCOUNT_DELETION_GRACE_DAYS = 30;

export type PendingDeletion = {
  requested_at: string;
  scheduled_for: string;
  /** Abonnements dont la résiliation a été programmée par cette demande, donc à reprendre. */
  paused_subscriptions: string[];
  /** Les e-mails marketing étaient actifs avant la demande. */
  restore_marketing: boolean;
};

export function getPendingDeletion(appMetadata: unknown): PendingDeletion | null {
  const pending = (appMetadata as { pending_deletion?: PendingDeletion | null } | null | undefined)?.pending_deletion;
  return pending?.scheduled_for ? pending : null;
}
