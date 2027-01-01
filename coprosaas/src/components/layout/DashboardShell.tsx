// ============================================================
// DashboardShell — Wrapper client gérant la sidebar mobile
// Sépare la logique d'état (client) du fetching (serveur)
// ============================================================
'use client';

import { Suspense, use, useEffect, useState, type ComponentProps } from 'react';
import Link from 'next/link';
import Sidebar from './Sidebar';
import Header from './Header';
import BottomNav from './BottomNav';
import CookiePreferencesButton from '@/components/CookiePreferencesButton';
import ScrollToTopButton from '@/components/ui/ScrollToTopButton';
import type { UserCopropriete, AppNotification, Role } from '@/types';

interface DashboardShellProps {
  children: React.ReactNode;
  coproprietes: UserCopropriete[];
  selectedCoproId: string | null;
  userRole: 'syndic' | 'copropriétaire';
  availableViewRoles: Role[];
  title: string;
  userName: string;
  notificationsPromise: Promise<AppNotification[]>;
  supportMode?: boolean;
}

type HeaderProps = Omit<ComponentProps<typeof Header>, 'notifications'>;
type SidebarProps = Omit<ComponentProps<typeof Sidebar>, 'supportUnreadCount'>;

// Les notifications arrivent en streaming : l'en-tête et la barre latérale s'affichent
// d'abord sans elles, puis sont remplacés dès que la promesse est résolue.
function HeaderWithNotifications({ notificationsPromise, ...props }: HeaderProps & { notificationsPromise: Promise<AppNotification[]> }) {
  return <Header {...props} notifications={use(notificationsPromise)} />;
}

function SidebarWithNotifications({ notificationsPromise, ...props }: SidebarProps & { notificationsPromise: Promise<AppNotification[]> }) {
  const notifications = use(notificationsPromise);
  return <Sidebar {...props} supportUnreadCount={notifications.filter((n) => n.type === 'support').length} />;
}

export default function DashboardShell({
  children,
  coproprietes,
  selectedCoproId,
  userRole,
  availableViewRoles,
  title,
  userName,
  notificationsPromise,
  supportMode,
}: DashboardShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    if (!sidebarOpen) return undefined;
    const declencheur = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-fermer-menu]')?.focus());
    const surTouche = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidebarOpen(false);
    };
    document.addEventListener('keydown', surTouche);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', surTouche);
      declencheur?.focus();
    };
  }, [sidebarOpen]);

  const sidebarProps: SidebarProps = {
    coproprietes,
    selectedCoproId,
    userRole,
    isOpen: sidebarOpen,
    onClose: () => setSidebarOpen(false),
    supportMode,
  };
  const headerProps: HeaderProps = {
    title,
    userRole,
    availableViewRoles,
    userName,
    onMenuOpen: () => setSidebarOpen(true),
  };

  return (
    <div className="flex min-h-screen w-full flex-col overflow-x-hidden bg-gray-50">
      <div className="flex flex-1 overflow-x-hidden">
        {/* Overlay sombre — masque le contenu derrière la sidebar sur mobile */}
        {sidebarOpen && (
          <div
            className="fixed inset-0 bg-black/40 z-30 lg:hidden"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
        )}

        <Suspense fallback={<Sidebar {...sidebarProps} supportUnreadCount={0} />}>
          <SidebarWithNotifications {...sidebarProps} notificationsPromise={notificationsPromise} />
        </Suspense>

        {/* Zone principale — neutralisée tant que le tiroir est ouvert */}
        <div className="flex min-h-screen min-w-0 flex-1 flex-col" inert={sidebarOpen}>
          <Suspense fallback={<Header {...headerProps} notifications={[]} />}>
            <HeaderWithNotifications {...headerProps} notificationsPromise={notificationsPromise} />
          </Suspense>
          {/* pb-28 hors grand écran pour ne pas cacher le contenu derrière la bottom nav */}
          <main className="flex-1 min-w-0 overflow-x-hidden">
            <div className="p-4 md:p-6 pb-28 lg:pb-6">
              {/* Largeur commune à tous les modules, alignée sur celle de l'en-tête. */}
              <div className="mx-auto w-full max-w-5xl">
                {children}
              </div>
            </div>
          </main>
        </div>
      </div>

      {/* Footer desktop pleine largeur avec colonne gauche alignée sur la sidebar */}
      <footer className="hidden lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] border-t border-gray-100 bg-white">
        <div aria-hidden="true" className="border-r border-gray-100 bg-white" />
        <div className="flex items-center justify-center gap-4 px-6 py-3">
          <Link href="/cgu" className="text-xs text-gray-500 hover:text-gray-700 transition-colors">CGU</Link>
          <span className="text-gray-200" aria-hidden="true">·</span>
          <Link href="/mentions-legales" className="text-xs text-gray-500 hover:text-gray-700 transition-colors">Mentions légales</Link>
          <span className="text-gray-200" aria-hidden="true">·</span>
          <Link href="/politique-confidentialite" className="text-xs text-gray-500 hover:text-gray-700 transition-colors">Confidentialité</Link>
          <span className="text-gray-200" aria-hidden="true">·</span>
          <CookiePreferencesButton className="text-xs text-gray-500 hover:text-gray-700 transition-colors" label="Cookies" />
        </div>
      </footer>

      <ScrollToTopButton />

      {/* Barre de navigation fixe en bas — mobile uniquement */}
      <BottomNav
        userRole={userRole}
        onMenuOpen={() => setSidebarOpen(true)}
      />
    </div>
  );
}
