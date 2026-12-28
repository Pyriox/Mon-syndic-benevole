'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Suspense } from 'react';
import type { ElementType } from 'react';
import { BarChart3, LayoutDashboard, Users, Building2, LifeBuoy, Mail, CreditCard, ScrollText } from 'lucide-react';

type NavItem = { href: string; label: string; icon: ElementType; soon?: boolean };

const NAV: NavItem[] = [
  { href: '/admin/dashboard',     label: 'Dashboard',      icon: LayoutDashboard },
  { href: '/admin/analytics',     label: 'Analytics',      icon: BarChart3 },
  { href: '/admin/utilisateurs',  label: 'Utilisateurs',   icon: Users },
  { href: '/admin/coproprietes',  label: 'Copropriétés',   icon: Building2 },
  { href: '/admin/abonnements',   label: 'Abonnements',    icon: CreditCard },
  { href: '/admin/emails',        label: 'Emails',         icon: Mail },
  { href: '/admin/support',       label: 'Support',        icon: LifeBuoy },
  { href: '/admin/journal',       label: 'Journal',        icon: ScrollText },
];

function AdminSidebarInner({ badges = {} }: { badges?: Record<string, number> }) {
  const pathname = usePathname();

  return (
    <nav className="w-full md:w-52 shrink-0 flex md:flex-col gap-1 md:gap-0.5 pt-0 md:pt-1 overflow-x-auto md:overflow-visible pb-1">
      {NAV.map(({ href, label, icon: Icon, soon }) => {
        const active = pathname === href || pathname.startsWith(href + '/');
        const badge = badges[href] ?? 0;
        const needsAttention = href === '/admin/support' && badge > 0;
        return (
          <Link
            key={href}
            href={soon ? '#' : href}
            aria-disabled={soon}
            title={label}
            className={`flex-1 sm:flex-none shrink-0 sm:min-w-[130px] md:min-w-0 flex items-center justify-center sm:justify-start gap-2 sm:gap-2.5 px-2 sm:px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
              active
                ? 'bg-white shadow-sm text-gray-900 border border-gray-200'
                : needsAttention
                  ? 'bg-red-50 text-red-700 border border-red-200 shadow-sm hover:bg-red-100'
                  : 'text-gray-500 hover:text-gray-800 hover:bg-white/70'
            } ${soon ? 'opacity-50 pointer-events-none' : ''}`}
          >
            <Icon size={15} className={active ? 'text-indigo-600' : needsAttention ? 'text-red-600' : 'text-gray-400'} />
            <span className="hidden sm:inline flex-1">{label}</span>
            {badge > 0 && (
              <span className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-white text-[10px] font-bold leading-none ${needsAttention ? 'bg-red-600 ring-4 ring-red-100' : 'bg-red-500'}`}>
                {badge > 99 ? '99+' : badge}
              </span>
            )}
            {soon && (
              <span className="hidden sm:inline text-[9px] font-semibold bg-gray-200 text-gray-500 px-1.5 py-0.5 rounded uppercase tracking-wide">
                Bientôt
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

export default function AdminSidebar({ badges = {} }: { badges?: Record<string, number> }) {
  return (
    <Suspense fallback={<nav className="w-full md:w-52 shrink-0" />}>
      <AdminSidebarInner badges={badges} />
    </Suspense>
  );
}
