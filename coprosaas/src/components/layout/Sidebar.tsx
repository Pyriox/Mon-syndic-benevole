'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  Building2,
  Users,
  Receipt,
  Wallet,
  FileText,
  CalendarDays,
  AlertTriangle,
  LogOut,
  UserCircle,
  CreditCard,
  HelpCircle,
  X,
  ArrowLeftRight,
  Settings2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import CoproSelector from './CoproSelector';
import { useHrefExercice } from './use-href-exercice';
import SiteLogo from '@/components/ui/SiteLogo';
import type { UserCopropriete } from '@/types';

interface SidebarProps {
  coproprietes: UserCopropriete[];
  selectedCoproId: string | null;
  userRole: 'syndic' | 'copropriétaire';
  isOpen?: boolean;
  onClose?: () => void;
  supportUnreadCount?: number;
  /** Session de support ouverte depuis l'admin. */
  supportMode?: boolean;
}

function NavLink({
  href,
  cible,
  label,
  icon: Icon,
  matchPrefix,
  excludePrefix,
  badge,
  pathname,
  onClose,
}: {
  href: string;
  /** Destination réelle quand elle porte des paramètres en plus de href. */
  cible?: string;
  label: string;
  icon: React.ElementType;
  matchPrefix?: string;
  excludePrefix?: string;
  badge?: number;
  pathname: string;
  onClose?: () => void;
}) {
  const prefix = matchPrefix ?? href;
  const matchesPrefix = pathname === href || pathname.startsWith(prefix + '/') || pathname === prefix;
  const isExcluded = excludePrefix ? pathname === excludePrefix || pathname.startsWith(excludePrefix + '/') : false;
  const isActive = matchesPrefix && !isExcluded;
  return (
    <Link
      href={cible ?? href}
      onClick={onClose}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        'flex items-center gap-3 px-3 py-2.5 lg:py-2 rounded-lg text-sm transition-all duration-150 group relative',
        isActive
          ? 'bg-blue-50 text-blue-700 font-semibold'
          : 'text-gray-500 hover:bg-gray-50 hover:text-gray-900 font-medium'
      )}
    >
      {isActive && (
        <span className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-5 bg-blue-600 rounded-full" />
      )}
      <Icon
        size={17}
        className={cn(
          'shrink-0 transition-colors',
          isActive ? 'text-blue-600' : 'text-gray-500 group-hover:text-gray-700'
        )}
      />
      <span className="flex-1 truncate">{label}</span>
      {!!badge && (
        <span className="shrink-0 w-2 h-2 rounded-full bg-blue-500 ring-2 ring-blue-100" />
      )}
    </Link>
  );
}

export default function Sidebar({ coproprietes, selectedCoproId, userRole, isOpen = false, onClose, supportUnreadCount = 0, supportMode = false }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const hrefExercice = useHrefExercice();

  const handleLogout = async () => {
    // La déconnexion normale est globale : en session de support, elle déconnecterait le vrai utilisateur partout.
    if (supportMode) {
      await fetch('/auth/support/exit', { method: 'POST' });
      router.push('/login');
      router.refresh();
      return;
    }
    // Le SDK Supabase n'est chargé qu'au moment de la déconnexion
    const { createClient } = await import('@/lib/supabase/client');
    await createClient().auth.signOut();
    router.push('/');
  };

  // Sections dynamiques : les liens pointent vers la copropriété sélectionnée
  const coproDetailHref = selectedCoproId ? `/coproprietes/${selectedCoproId}` : '/coproprietes';
  const coproSettingsHref = selectedCoproId ? `/coproprietes/${selectedCoproId}/parametrage` : '/coproprietes';

  const syndicNav = [
    {
      items: [
        { href: '/dashboard', label: 'Tableau de bord', icon: LayoutDashboard },
      ],
    },
    {
      label: 'Copropriété',
      items: [
        {
          href: coproDetailHref,
          label: 'Lots & bâtiment',
          icon: Building2,
          matchPrefix: selectedCoproId ? `/coproprietes/${selectedCoproId}` : '/coproprietes',
          excludePrefix: selectedCoproId ? `/coproprietes/${selectedCoproId}/parametrage` : undefined,
        },
        { href: '/coproprietaires', label: 'Copropriétaires', icon: Users },
        {
          href: coproSettingsHref,
          label: 'Paramétrage',
          icon: Settings2,
          matchPrefix: selectedCoproId ? `/coproprietes/${selectedCoproId}/parametrage` : '/coproprietes',
        },
      ],
    },
    {
      label: 'AG & Finances',
      items: [
        { href: '/assemblees', label: 'Assemblées Générales', icon: CalendarDays },
        { href: '/appels-de-fonds', label: 'Appels de fonds', icon: Wallet },
        { href: '/depenses', label: 'Dépenses', icon: Receipt },
        { href: '/regularisation', label: 'Régularisation', icon: ArrowLeftRight },
      ],
    },
    {
      label: 'Gestion',
      items: [
        { href: '/documents', label: 'Documents', icon: FileText },
        { href: '/incidents', label: 'Incidents / Travaux', icon: AlertTriangle },
      ],
    },
    {
      items: [
        { href: '/aide', label: 'Aide & Contact', icon: HelpCircle },
      ],
    },
  ];

  const coproprietaireNav = [
    {
      items: [
        { href: '/dashboard', label: 'Tableau de bord', icon: LayoutDashboard },
      ],
    },
    {
      label: 'Ma copropriété',
      items: [
        { href: '/lots', label: 'Lots & bâtiment', icon: Building2 },
        { href: '/coproprietaires', label: 'Copropriétaires', icon: Users },
        { href: '/assemblees', label: 'Assemblées Générales', icon: CalendarDays },
        { href: '/appels-de-fonds', label: 'Mes charges', icon: Wallet },
        { href: '/depenses', label: 'Dépenses', icon: Receipt },
        { href: '/regularisation', label: 'Régularisation', icon: ArrowLeftRight },
        { href: '/documents', label: 'Documents', icon: FileText },
        { href: '/incidents', label: 'Incidents / Travaux', icon: AlertTriangle },
      ],
    },
    {
      items: [
        { href: '/aide', label: 'Aide & Contact', icon: HelpCircle },
      ],
    },
  ];

  const navSections = userRole === 'syndic' ? syndicNav : coproprietaireNav;

  return (
    <aside
      aria-label="Menu principal"
      className={cn(
        // Base : colonne flex, fond blanc, bordure droite
        'flex flex-col bg-white border-r border-gray-100 h-full',
        // Mobile et tablette : tiroir fixe superposé, largeur confortable pour le tactile
        'fixed top-0 left-0 bottom-0 z-40 w-72 duration-300 ease-in-out',
        // Grand écran : position normale dans le flux flex, largeur standard
        'lg:sticky lg:top-0 lg:self-start lg:h-screen lg:w-60 lg:z-auto lg:translate-x-0 lg:visible',
        // Fermé, le tiroir est invisible pour sortir ses liens de la navigation au clavier.
        // La visibilité n'est animée qu'à la fermeture : à l'ouverture le focus doit pouvoir entrer tout de suite.
        isOpen ? 'visible translate-x-0 shadow-2xl transition-transform' : 'invisible -translate-x-full transition-[transform,visibility]',
      )}
    >
      {/* Logo + bouton fermer (mobile) */}
      <div className="px-5 pt-6 pb-4">
        <div className="flex items-center gap-2.5">
          <SiteLogo size={32} />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-bold text-gray-900 leading-tight truncate">Mon Syndic</p>
            <p className="text-xs font-semibold text-blue-600 leading-tight">Bénévole</p>
          </div>
          {/* Bouton fermer visible uniquement hors grand écran */}
          <button
            onClick={onClose}
            data-fermer-menu
            className="lg:hidden p-2 rounded-lg text-gray-600 hover:text-gray-800 hover:bg-gray-100 transition-colors shrink-0"
            aria-label="Fermer le menu"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      {/* Sélecteur de copropriété */}
      <CoproSelector coproprietes={coproprietes} selectedId={selectedCoproId} userRole={userRole} />

      {/* Navigation */}
      <nav className="flex-1 px-3 pb-4 space-y-5 overflow-y-auto">
        {navSections.map((section, idx) => (
          <div key={idx}>
            {section.label && (
              <p className="px-3 mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">
                {section.label}
              </p>
            )}
            <div className="space-y-0.5">
              {section.items.map((item) => (
                <NavLink key={item.href} {...item} cible={hrefExercice(item.href)} pathname={pathname} onClose={onClose} badge={item.href === '/aide' ? supportUnreadCount : undefined} />
              ))}
            </div>
          </div>
        ))}
      </nav>

      {/* Bas de sidebar : abonnement, profil + déconnexion */}
      <div className="px-3 py-4 border-t border-gray-100 space-y-0.5">
        {userRole === 'syndic' && (
          <NavLink href="/abonnement" label="Abonnement" icon={CreditCard} pathname={pathname} onClose={onClose} />
        )}
        <NavLink href="/profil" label="Mon profil" icon={UserCircle} pathname={pathname} onClose={onClose} />
        <button
          onClick={() => { onClose?.(); handleLogout(); }}
          className="flex items-center gap-3 px-3 py-2.5 lg:py-2 rounded-lg text-sm font-medium w-full
                     text-gray-600 hover:bg-red-50 hover:text-red-600 transition-all duration-150 group"
        >
          <LogOut size={17} className="shrink-0 text-gray-500 group-hover:text-red-500 transition-colors" />
          <span>Déconnexion</span>
        </button>
      </div>
    </aside>
  );
}
