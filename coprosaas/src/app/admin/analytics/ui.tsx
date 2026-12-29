// Composants d'affichage de la page Analytics.
import type { ElementType, ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, TrendingDown, TrendingUp } from 'lucide-react';
import type { SourceMetric, TrendValue } from './metrics';

// ── Utilitaires d'affichage ─────────────────────────────────────

export function fmtNumber(value: number) {
  return new Intl.NumberFormat('fr-FR').format(value);
}

export function fmtEur(value: number) {
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency', currency: 'EUR', maximumFractionDigits: 0,
  }).format(value);
}

function fmtDateTime(value: string) {
  return new Date(value).toLocaleString('fr-FR', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris',
  });
}

export function relativeTime(iso: string | null): string {
  if (!iso) return '—';
  const diff = Date.now() - Date.parse(iso);
  if (diff < 60_000) return "a l'instant";
  if (diff < 3_600_000) return `il y a ${Math.floor(diff / 60_000)} min`;
  if (diff < 86_400_000) return `il y a ${Math.floor(diff / 3_600_000)} h`;
  if (diff < 7 * 86_400_000) return `il y a ${Math.floor(diff / 86_400_000)} j`;
  return fmtDateTime(iso);
}

export function maskEmail(email: string | null): string {
  if (!email) return '—';
  const at = email.indexOf('@');
  if (at < 0) return email.slice(0, 3) + '***';
  const local = email.slice(0, at);
  const domain = email.slice(at);
  const visible = Math.min(2, local.length);
  return `${local.slice(0, visible)}${'*'.repeat(Math.max(2, local.length - visible))}${domain}`;
}

export function fmtDuration(minutes: number | null): string {
  if (minutes === null) return '—';
  if (minutes < 1) return '< 1 min';
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

function pct(part: number, total: number) {
  if (!total) return 0;
  return Math.round((part / total) * 100);
}

// ── Composants UI ───────────────────────────────────────────────

/** `inverse` : une hausse est une mauvaise nouvelle (résiliations, paiements échoués). */
export function TrendBadge({ trend, previousLabel = '7j prec.', inverse = false }: { trend: TrendValue; previousLabel?: string; inverse?: boolean }) {
  if (trend.pct === null) {
    return <span className="text-xs text-gray-400">vs {previousLabel} : {trend.prev}</span>;
  }
  if (trend.pct === 0) {
    return <span className="text-xs text-gray-400">= {previousLabel} ({trend.prev})</span>;
  }
  const up = trend.pct > 0;
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium ${up !== inverse ? 'text-emerald-600' : 'text-red-500'}`}>
      {up ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
      {up ? '+' : ''}{trend.pct}% vs {previousLabel} ({trend.prev})
    </span>
  );
}

export function StatCard({
  label, value, sub, hint, icon: Icon, tone, trend, previousLabel, inverseTrend,
}: {
  label: string; value: string; sub?: string; hint?: ReactNode;
  icon: ElementType; tone: string; trend?: TrendValue; previousLabel?: string; inverseTrend?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</p>
          <p className="mt-1 text-2xl font-bold text-gray-900 truncate">{value}</p>
          {sub && <p className="mt-0.5 text-xs font-medium text-gray-600">{sub}</p>}
          {hint && <p className="mt-1 text-xs text-gray-500">{hint}</p>}
          {trend && <div className="mt-1"><TrendBadge trend={trend} previousLabel={previousLabel} inverse={inverseTrend} /></div>}
        </div>
        <div className={`shrink-0 rounded-xl p-2.5 ${tone}`}>
          <Icon size={18} />
        </div>
      </div>
    </div>
  );
}

export function AlertCard({
  label, value, detail, level,
}: {
  label: string; value: string; detail?: string;
  level: 'ok' | 'warn' | 'error';
}) {
  const styles = {
    ok:    { card: 'border-emerald-200 bg-emerald-50', title: 'text-emerald-800', val: 'text-emerald-700', icon: <CheckCircle2 size={18} className="text-emerald-500 shrink-0" /> },
    warn:  { card: 'border-amber-200  bg-amber-50',   title: 'text-amber-800',   val: 'text-amber-700',   icon: <AlertTriangle size={18} className="text-amber-500 shrink-0" /> },
    error: { card: 'border-red-200    bg-red-50',     title: 'text-red-800',     val: 'text-red-700',     icon: <AlertTriangle size={18} className="text-red-500 shrink-0" /> },
  }[level];
  return (
    <div className={`rounded-2xl border p-4 ${styles.card}`}>
      <div className="flex items-start gap-3">
        {styles.icon}
        <div>
          <p className={`text-xs font-semibold uppercase tracking-wide ${styles.title}`}>{label}</p>
          <p className={`mt-1 text-2xl font-bold ${styles.val}`}>{value}</p>
          {detail && <p className={`mt-0.5 text-xs ${styles.title} opacity-75`}>{detail}</p>}
        </div>
      </div>
    </div>
  );
}

export function SectionHeader({ icon: Icon, title, subtitle }: { icon: ElementType; title: string; subtitle?: string }) {
  return (
    <div className="flex items-start gap-2 mb-4">
      <div className="mt-0.5 shrink-0 rounded-lg bg-indigo-50 p-1.5">
        <Icon size={15} className="text-indigo-600" />
      </div>
      <div>
        <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
        {subtitle && <p className="text-xs text-gray-500 mt-0.5">{subtitle}</p>}
      </div>
    </div>
  );
}

export function FunnelStep({
  value, label, source, colorClass,
}: {
  value: number | null; label: string; source: string; colorClass: string;
}) {
  return (
    <div className={`min-w-[88px] flex-1 rounded-xl border px-3 py-3 text-center ${colorClass}`}>
      <p className="text-xl font-bold">{value === null ? '—' : fmtNumber(value)}</p>
      <p className="text-xs font-medium mt-0.5">{label}</p>
      <p className="text-[10px] opacity-60 mt-0.5">{source}</p>
    </div>
  );
}

export function FunnelArrow({ rate }: { rate: number | null }) {
  return (
    <div className="flex shrink-0 flex-col items-center justify-center gap-0.5 px-1">
      <span className="text-lg leading-none text-gray-300">→</span>
      {rate !== null && (
        <span className="rounded bg-indigo-50 px-1 py-0.5 text-[10px] font-semibold text-indigo-600">{rate}%</span>
      )}
    </div>
  );
}

export function BreakdownBar({ items }: { items: Array<{ label: string; value: number }> }) {
  const total = items.reduce((s, i) => s + i.value, 0);
  return (
    <div className="mt-3 space-y-3">
      {items.map((item) => (
        <div key={item.label} className="space-y-1">
          <div className="flex justify-between text-xs">
            <span className="text-gray-700">{item.label}</span>
            <span className="font-medium text-gray-900">
              {fmtNumber(item.value)} <span className="text-gray-400">({pct(item.value, total)}%)</span>
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-gray-100">
            <div className="h-full rounded-full bg-indigo-500" style={{ width: `${pct(item.value, total)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function DiagTable({ title, items }: { title: string; items: SourceMetric[] }) {
  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
      <h3 className="mb-3 text-sm font-semibold text-gray-900">{title}</h3>
      <div className="overflow-x-auto">
        <table className="min-w-full text-xs">
          <thead>
            <tr className="border-b border-gray-100 text-left text-[10px] uppercase tracking-wide text-gray-400">
              <th className="pb-2 pr-4 font-semibold">Signal</th>
              <th className="pb-2 pr-4 font-semibold">7 j</th>
              <th className="pb-2 pr-4 font-semibold">30 j</th>
              <th className="pb-2 font-semibold">Source</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.label} className="border-b border-gray-50 last:border-0">
                <td className="py-1.5 pr-4 font-medium text-gray-900">{item.label}</td>
                <td className="py-1.5 pr-4 text-gray-700">{item.value7d === null ? '—' : fmtNumber(item.value7d)}</td>
                <td className="py-1.5 pr-4 text-gray-700">{item.value30d === null ? '—' : fmtNumber(item.value30d)}</td>
                <td className="py-1.5 text-gray-400">{item.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
