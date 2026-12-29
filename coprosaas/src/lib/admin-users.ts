// Règles communes à la liste, à la fiche et à l'export des comptes.
import type { AdminUserRow, AdminUsersKpis } from '@/lib/admin-overview';

const DAY_MS = 86_400_000;

/**
 * Dernière visite : le signal d'activité prime, la connexion sert de repli.
 * Ni les e-mails envoyés ni la date d'inscription ne sont des visites. `null` : jamais venu.
 */
export function lastVisitAt(lastActiveAt: string | null | undefined, lastSignInAt: string | null | undefined): string | null {
  return lastActiveAt ?? lastSignInAt ?? null;
}

/** Retire les comptes admin des compteurs calculés en base : ils portent sur les clients. */
export function excludeAdminsFromKpis(
  kpis: AdminUsersKpis,
  admins: Array<Pick<AdminUserRow, 'meta_role' | 'email_confirmed_at' | 'created_at'>>,
  now: Date,
): AdminUsersKpis {
  const members = admins.filter((user) => user.meta_role === 'copropriétaire');
  const syndics = admins.filter((user) => user.meta_role !== 'copropriétaire');
  const verified = (users: typeof admins) => users.filter((user) => user.email_confirmed_at).length;
  const createdWithin = (days: number) => admins.filter((user) => Date.parse(user.created_at) >= now.getTime() - days * DAY_MS).length;

  return {
    ...kpis,
    total: kpis.total - admins.length,
    syndics: kpis.syndics - syndics.length,
    members: kpis.members - members.length,
    syndics_verified: kpis.syndics_verified - verified(syndics),
    members_verified: kpis.members_verified - verified(members),
    unconfirmed: kpis.unconfirmed - (admins.length - verified(admins)),
    new_7d: kpis.new_7d - createdWithin(7),
    new_30d: kpis.new_30d - createdWithin(30),
  };
}

/** Sépare les copropriétés gérées de celles où le compte n'est que copropriétaire. */
export function splitLinkedCopros<T extends { id: string }>(managed: T[], memberOf: T[]) {
  const seen = new Set(managed.map((copro) => copro.id));
  const memberOnly: T[] = [];
  for (const copro of memberOf) {
    if (seen.has(copro.id)) continue;
    seen.add(copro.id);
    memberOnly.push(copro);
  }
  return { managed, memberOnly };
}
