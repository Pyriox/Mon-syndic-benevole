import { AlertTriangle, Building2, CalendarDays, DoorOpen, UserCheck, Users, Wallet } from 'lucide-react';
import type { loadPlatformTotals } from '../load';
import { fmtNumber, SectionHeader, StatCard } from '../ui';

export default function PlatformSection({ totals }: { totals: Awaited<ReturnType<typeof loadPlatformTotals>> }) {
  const show = (value: number | null) => (value === null ? '—' : fmtNumber(value));
  const { users } = totals;

  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
      <SectionHeader icon={Building2} title="Plateforme en chiffres" subtitle="Totaux depuis l’origine · hors données des comptes admin" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Copropriétés" value={show(totals.copros)} icon={Building2} tone="bg-teal-50 text-teal-600" />
        <StatCard label="Lots gérés" value={show(totals.lots)} icon={DoorOpen} tone="bg-violet-50 text-violet-600" />
        <StatCard label="Copropriétaires" value={show(totals.owners)} icon={UserCheck} tone="bg-green-50 text-green-600" />
        <StatCard
          label="Comptes"
          value={show(users?.total ?? null)}
          hint={users ? `${fmtNumber(users.verified)} e-mails vérifiés · ${fmtNumber(users.members)} membres` : undefined}
          icon={Users}
          tone="bg-indigo-50 text-indigo-600"
        />
        <StatCard label="Assemblées" value={show(totals.ags)} icon={CalendarDays} tone="bg-pink-50 text-pink-600" />
        <StatCard label="Appels de fonds" value={show(totals.calls)} icon={Wallet} tone="bg-amber-50 text-amber-600" />
        <StatCard label="Incidents ouverts" value={show(totals.incidents)} icon={AlertTriangle} tone="bg-red-50 text-red-600" />
      </div>
    </section>
  );
}
