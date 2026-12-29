import Link from 'next/link';
import AdminExportLink from '../../AdminExportLink';
import { PERIOD_OPTIONS, type PeriodDays } from '../period';

export default function PeriodSelector({ days }: { days: PeriodDays }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-1.5 text-xs" role="group" aria-label="Période">
        {PERIOD_OPTIONS.map((option) => (
          <Link
            key={option}
            href={`/admin/analytics?period=${option}`}
            scroll={false}
            aria-current={option === days ? 'true' : undefined}
            className={`rounded-full border px-3 py-1 font-medium ${option === days ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-400'}`}
          >
            {option} jours
          </Link>
        ))}
        <span className="ml-1 text-gray-500">Acquisition et activité</span>
      </div>
      <AdminExportLink resource="analytics" params={{ period: String(days) }} />
    </div>
  );
}
