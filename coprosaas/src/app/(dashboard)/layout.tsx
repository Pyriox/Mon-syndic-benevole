// ============================================================
// Layout du dashboard (entourant toutes les pages protégées)
// Contient la Sidebar + Header + zone de contenu principale
// ============================================================
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { cookies } from 'next/headers';
import { createClient, getAuthUser } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getDashboardLayoutData, getSyndicNotifications, getCoproNotifications } from '@/lib/cached-queries';
import { getAvailableDashboardRoles, normalizeDashboardViewMode, resolveDashboardRole } from '@/lib/dashboard-view-mode';
import ActivityHeartbeat from '@/components/ActivityHeartbeat';
import DashboardShell from '@/components/layout/DashboardShell';
import DashboardTracker from '@/components/DashboardTracker';
import InternalPageTracker from '@/components/InternalPageTracker';
import SupportBanner from '@/components/SupportBanner';
import { getSupportSession } from '@/lib/support-session';
import { Toaster } from 'sonner';
import { Suspense } from 'react';
import type { UserCopropriete, AppNotification } from '@/types';

interface DashboardLayoutProps {
  children: React.ReactNode;
}

export default async function DashboardLayout({ children }: DashboardLayoutProps) {
  // Vérification de la session côté serveur
  // getAuthUser() est wrappé avec React.cache → partagé avec requireCoproAccess dans les pages
  // → 1 seul appel auth.getUser() (réseau) par request au lieu de 2
  const user = await getAuthUser();

  // Redirection si non connecté
  if (!user) {
    redirect('/login');
  }

  // Client Supabase (même instance React.cache que getAuthUser — 0 overhead)
  const supabase = await createClient();

  // Récupération du profil et des copropriétés (mise en cache 30 s côté serveur)
  const { profile, syndicCopros, coproRows, coproRowsByEmail } = await getDashboardLayoutData(
    user.id,
    user.email ?? '',
  );

  const userName = profile?.full_name ?? user.email ?? '';

  // Fusionne les coproprietaires trouvés par user_id et par email (non liés)
  const linkedCoproIds = new Set((coproRows ?? []).map((r) => r.copropriete_id));
  const unlinkedRows = (coproRowsByEmail ?? []).filter((r) => !linkedCoproIds.has(r.copropriete_id));
  const allCoproRows = [...(coproRows ?? []), ...unlinkedRows];

  // Auto-liaison : si des fiches sont trouvées par email sans user_id, on les lie après la réponse
  if (unlinkedRows.length > 0 && user.email) {
    const userId = user.id;
    const userEmail = user.email.toLowerCase();
    after(async () => {
      try {
        const admin = createAdminClient();
        await admin
          .from('coproprietaires')
          .update({ user_id: userId })
          .eq('email', userEmail)
          .is('user_id', null);
      } catch {
        // Silencieux — non critique
      }
    });
  }

  // Déduplique et fusionne les deux listes avec le rôle associé
  const syndicIds = new Set((syndicCopros ?? []).map((c) => c.id));
  const coproIds = new Set(
    allCoproRows
      .map((row) => (row.coproprietes as unknown as { id: string } | null)?.id)
      .filter((id): id is string => Boolean(id))
  );
  const userCoproprietes: UserCopropriete[] = [
    ...(syndicCopros ?? []).map((c) => ({
      id: c.id,
      nom: c.nom,
      adresse: c.adresse,
      ville: c.ville,
      role: 'syndic' as const,
    })),
    ...allCoproRows
      .filter((row) => {
        const copro = row.coproprietes as unknown as { id: string } | null;
        return copro && !syndicIds.has(copro.id);
      })
      .map((row) => {
        const copro = row.coproprietes as unknown as { id: string; nom: string; adresse: string; ville: string };
        return {
          id: copro.id,
          nom: copro.nom,
          adresse: copro.adresse,
          ville: copro.ville,
          role: 'copropriétaire' as const,
        };
      }),
  ];

  // --- Copropriété sélectionnée (cookie) ---
  const cookieStore = await cookies();
  let selectedCoproId = cookieStore.get('selected_copro_id')?.value ?? null;
  const preferredViewMode = normalizeDashboardViewMode(cookieStore.get('dashboard_view_mode')?.value ?? null);

  // Si la valeur du cookie n'est plus valide (copropriété supprimée), fallback sur la première
  if (selectedCoproId && !userCoproprietes.find((c) => c.id === selectedCoproId)) {
    selectedCoproId = null;
  }
  if (!selectedCoproId && userCoproprietes.length > 0) {
    // Même repli que requireCoproAccess : respecter la vue préférée.
    const preferee = preferredViewMode
      ? userCoproprietes.find((c) => resolveDashboardRole({
          preferredMode: preferredViewMode,
          hasSyndicAccess: syndicIds.has(c.id),
          hasCoproAccess: coproIds.has(c.id),
          defaultRole: 'syndic',
        }) === resolveDashboardRole({
          preferredMode: preferredViewMode,
          hasSyndicAccess: syndicIds.size > 0,
          hasCoproAccess: coproIds.size > 0,
          defaultRole: 'syndic',
        }))
      : undefined;
    selectedCoproId = (preferee ?? userCoproprietes[0]).id;
  }

  const selectedCopro = userCoproprietes.find((c) => c.id === selectedCoproId) ?? null;
  // Utilise le rôle de la copropriété sélectionnée, ou le rôle déterminé depuis la DB en fallback
  // Nouveau compte sans aucune copropriété → syndic par défaut
  const accountRoleFromDb: 'syndic' | 'copropriétaire' =
    (syndicCopros ?? []).length > 0 ? 'syndic' :
    allCoproRows.length > 0 ? 'copropriétaire' :
    'syndic';
  const hasSelectedSyndicAccess = selectedCoproId ? syndicIds.has(selectedCoproId) : false;
  const hasSelectedCoproAccess = selectedCoproId ? coproIds.has(selectedCoproId) : false;
  const availableViewRoles = getAvailableDashboardRoles({
    hasSyndicAccess: hasSelectedSyndicAccess,
    hasCoproAccess: hasSelectedCoproAccess,
  });
  const userRole = selectedCoproId
    ? resolveDashboardRole({
        preferredMode: preferredViewMode,
        hasSyndicAccess: hasSelectedSyndicAccess,
        hasCoproAccess: hasSelectedCoproAccess,
        defaultRole: 'syndic',
      }) ?? accountRoleFromDb
    : accountRoleFromDb;

  // --- Notifications : chargées en streaming (promesse résolue côté client via use()) ---
  // La barre latérale, l'en-tête et la page ne sont plus bloqués par ces 3 sources (en parallèle).

  const fetchDynamicNotifications = (): Promise<AppNotification[]> => {
    if (selectedCoproId && userRole === 'syndic') {
      return getSyndicNotifications(selectedCoproId);
    }
    if (selectedCoproId && userRole === 'copropriétaire') {
      return getCoproNotifications(user.id, selectedCoproId);
    }
    return Promise.resolve([]);
  };

  const fetchSupportNotifications = async (): Promise<AppNotification[]> => {
    try {
      // Une seule requête : messages non lus + sujet du ticket (jointure)
      const { data: unreadMsgs } = await supabase
        .from('support_messages')
        .select('ticket_id, support_tickets(subject)')
        .eq('author', 'admin')
        .eq('client_read', false);

      if (!unreadMsgs || unreadMsgs.length === 0) return [];

      const byTicket = new Map<string, { subject: string; count: number }>();
      for (const msg of unreadMsgs as unknown as Array<{ ticket_id: string; support_tickets: { subject: string } | { subject: string }[] | null }>) {
        const ticket = Array.isArray(msg.support_tickets) ? msg.support_tickets[0] : msg.support_tickets;
        const entry = byTicket.get(msg.ticket_id);
        if (entry) entry.count += 1;
        else byTicket.set(msg.ticket_id, { subject: ticket?.subject ?? 'Support', count: 1 });
      }

      return [...byTicket.entries()].slice(0, 3).map(([ticketId, { subject, count }]) => ({
        id: `support-${ticketId}`,
        type: 'support',
        label: subject,
        sublabel: `${count} nouveau${count > 1 ? 'x' : ''} message${count > 1 ? 's' : ''} du support`,
        href: `/aide?ticket=${ticketId}`,
        severity: 'info' as const,
        isRead: false,
        source: 'support' as const,
        canMarkRead: false,
      }));
    } catch {
      // Tables support pas encore créées ou autre erreur non bloquante
      return [];
    }
  };

  const loadNotifications = async (): Promise<AppNotification[]> => {
    const [persistentNotifsResult, dynamicNotifs, supportNotifs] = await Promise.all([
      supabase
        .from('app_notifications')
        .select('id, type, severity, title, body, href, action_label, is_read, created_at, copropriete_id')
        .eq('user_id', user.id)
        .or(selectedCoproId ? `copropriete_id.is.null,copropriete_id.eq.${selectedCoproId}` : 'copropriete_id.is.null')
        .order('created_at', { ascending: false })
        .limit(30),
      fetchDynamicNotifications(),
      fetchSupportNotifications(),
    ]);

    return [
      ...(persistentNotifsResult.data ?? []).map((n) => ({
        id: n.id,
        type: n.type,
        severity: n.severity,
        title: n.title,
        body: n.body ?? undefined,
        href: n.href,
        actionLabel: n.action_label ?? undefined,
        isRead: n.is_read,
        createdAt: n.created_at,
        source: 'persistent' as const,
        canMarkRead: true,
      })),
      ...dynamicNotifs.map((notification) => ({
        ...notification,
        source: 'dynamic' as const,
        canMarkRead: false,
      })),
      ...supportNotifs,
    ];
  };

  // Non attendue ici : l'erreur est absorbée pour ne pas faire tomber le layout.
  const notificationsPromise = loadNotifications().catch((): AppNotification[] => []);

  // last_active_at est mis à jour par ActivityHeartbeat (/api/activity/ping, toutes les 5 min).
  // En session de support, ni activité ni statistiques : ce n'est pas l'utilisateur qui navigue.
  const support = await getSupportSession();

  return (
    <>
      <DashboardShell
        coproprietes={userCoproprietes}
        selectedCoproId={selectedCoproId}
        userRole={userRole}
        availableViewRoles={availableViewRoles}
        title={selectedCopro?.nom ?? 'Mon Syndic Bénévole'}
        userName={userName}
        notificationsPromise={notificationsPromise}
        supportMode={Boolean(support)}
      >
        <Toaster richColors position="top-right" />
        {!support && (
          <>
            <ActivityHeartbeat />
            <Suspense>
              <InternalPageTracker role={userRole} />
            </Suspense>
            <Suspense>
              <DashboardTracker userRole={userRole} />
            </Suspense>
          </>
        )}
        {children}
      </DashboardShell>
      {support && <SupportBanner userEmail={user.email ?? userName} />}
    </>
  );
}
