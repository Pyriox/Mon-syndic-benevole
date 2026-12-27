'use client';

import dynamic from 'next/dynamic';
import type { AdminSupportShellProps } from './AdminSupportShell';

const AdminSupportShell = dynamic(() => import('./AdminSupportShell'), {
  ssr: false,
  loading: () => (
    <div className="rounded-2xl border border-gray-200 bg-white px-5 py-8 text-sm text-gray-400">
      Chargement du module support...
    </div>
  ),
});

export default function AdminSupportShellLazy(props: AdminSupportShellProps) {
  return <AdminSupportShell {...props} />;
}
