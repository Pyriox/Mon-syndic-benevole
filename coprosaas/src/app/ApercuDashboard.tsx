// Aperçu statique du tableau de bord syndic affiché sur la page d'accueil (données fictives).
// À tenir aligné sur (dashboard)/dashboard : SyndicBilan.tsx et DashboardSections.tsx.
import {
  AlertTriangle, Banknote, BellRing, CalendarDays, ChevronLeft, ChevronRight, Download,
  HandCoins, HardHat, PiggyBank, Receipt, Wallet, type LucideIcon,
} from 'lucide-react';

const ANNEE = 2027;

const BUDGETS: Array<{
  libelle: string;
  aide: string;
  icone: LucideIcon;
  montant: string;
  fond: string;
  pastille: string;
  titre: string;
  piste: string;
  barre: string;
  barres: Array<[string, string, number]>;
  constat: string;
  classeConstat: string;
}> = [
  {
    libelle: 'Charges courantes', aide: 'Budget prévisionnel', icone: Receipt, montant: '12 000,00 €',
    fond: 'border-blue-200 bg-blue-50', pastille: 'bg-blue-600', titre: 'text-blue-900', piste: 'bg-blue-100', barre: 'bg-blue-500',
    barres: [['Appelé', '6 000,00 €', 50], ['Dépensé', '4 320,00 €', 36]],
    constat: 'Disponible : 7\u00a0680,00\u00a0€', classeConstat: 'text-gray-700',
  },
  {
    libelle: 'Travaux', aide: 'Travaux votés en AG', icone: HardHat, montant: '3 500,00 €',
    fond: 'border-orange-200 bg-orange-50', pastille: 'bg-orange-500', titre: 'text-orange-900', piste: 'bg-orange-100', barre: 'bg-orange-500',
    barres: [['Appelé', '3 500,00 €', 100], ['Dépensé', '0,00 €', 0]],
    constat: 'Disponible : 3\u00a0500,00\u00a0€', classeConstat: 'text-gray-700',
  },
  {
    libelle: 'Fonds de travaux', aide: 'Cotisation légale (loi ALUR)', icone: PiggyBank, montant: '1 200,00 €',
    fond: 'border-violet-200 bg-violet-50', pastille: 'bg-violet-600', titre: 'text-violet-900', piste: 'bg-violet-100', barre: 'bg-violet-500',
    barres: [['Appelé', '600,00 €', 50]],
    constat: 'Conservé en réserve, hors dépenses', classeConstat: 'text-violet-700',
  },
];

const SITUATION: Array<{ titre: string; valeur: string; detail: string; icone: LucideIcon; fond: string; couleur: string }> = [
  { titre: 'Sommes dues', valeur: '640,00 €', detail: 'dont 640,00 € en retard', icone: Wallet, fond: 'bg-red-600', couleur: 'text-red-600' },
  { titre: 'Incidents ouverts', valeur: '2', detail: 'Hors travaux planifiés', icone: AlertTriangle, fond: 'bg-orange-500', couleur: 'text-gray-900' },
  { titre: 'Prochaine AG', valeur: `30/03/${ANNEE}`, detail: 'Assemblée générale', icone: CalendarDays, fond: 'bg-indigo-600', couleur: 'text-gray-900' },
];

function Resume({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-2.5">
      <span className="shrink-0 rounded-full bg-emerald-600 p-1.5 text-white"><Wallet size={compact ? 12 : 14} /></span>
      <div className="min-w-0">
        <p className="text-xs font-bold text-emerald-900">Budget {ANNEE} disponible : 11 180,00 €</p>
        <p className="text-[10px] text-gray-700">Dépenses : 4 320,00 € sur 15 500,00 € votés (28 %), hors fonds de travaux.</p>
      </div>
    </div>
  );
}

function CarteBudget({ budget }: { budget: (typeof BUDGETS)[number] }) {
  const Icone = budget.icone;
  return (
    <div className={`flex flex-col rounded-xl border p-2.5 ${budget.fond}`}>
      <div className="flex items-center gap-2">
        <span className={`hidden shrink-0 rounded-lg p-1.5 text-white md:block ${budget.pastille}`}><Icone size={12} /></span>
        <div className="min-w-0">
          <p className={`text-[11px] font-semibold ${budget.titre}`}>{budget.libelle}</p>
          <p className="truncate text-[9px] text-gray-600">{budget.aide}</p>
        </div>
      </div>
      <p className="mt-1.5 whitespace-nowrap text-sm font-bold text-gray-900 md:text-base">{budget.montant}</p>
      <p className="text-[9px] text-gray-600">Budget voté</p>
      <div className="mt-1.5 space-y-1.5">
        {budget.barres.map(([nom, valeur, part]) => (
          <div key={nom}>
            <div className="flex flex-wrap justify-between gap-x-1 text-[9px]">
              <span className="text-gray-600">{nom}</span>
              <span className="whitespace-nowrap text-gray-600">
                <span className="font-semibold text-gray-900">{valeur}</span> · {part} %
              </span>
            </div>
            <div className={`mt-0.5 h-1.5 rounded-full ${budget.piste}`}>
              <div className={`h-full rounded-full ${budget.barre}`} style={{ width: `${part}%` }} />
            </div>
          </div>
        ))}
      </div>
      <p className={`mt-auto pt-1.5 text-[9px] font-semibold ${budget.classeConstat}`}>{budget.constat}</p>
    </div>
  );
}

export function ApercuDashboardMobile() {
  return (
    <>
      <Resume compact />
      <CarteBudget budget={BUDGETS[0]} />
      <div className="space-y-2">
        {SITUATION.map(({ titre, valeur, icone: Icone, fond, couleur }) => (
          <div key={titre} className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white p-2.5">
            <span className={`shrink-0 rounded-lg p-1.5 text-white ${fond}`}><Icone size={12} /></span>
            <p className="flex-1 text-[11px] text-gray-600">{titre}</p>
            <p className={`text-xs font-bold ${couleur}`}>{valeur}</p>
          </div>
        ))}
      </div>
    </>
  );
}

export default function ApercuDashboard() {
  return (
    <div className="space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-bold text-gray-900">Bonjour, Marie</p>
          <p className="text-[10px] text-gray-500">12 lots · 10 copropriétaires</p>
        </div>
        <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-2 py-1">
          <ChevronLeft size={11} className="text-gray-500" />
          <span className="text-[11px] font-semibold text-gray-900">{ANNEE}</span>
          <ChevronRight size={11} className="text-gray-500" />
        </div>
      </div>

      <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5">
        <BellRing size={12} className="shrink-0 text-amber-700" />
        <p className="flex-1 text-[10px] font-semibold text-amber-800">
          Assemblée Générale dans{' '}
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-700">J−15</span>
        </p>
        <span className="rounded-lg bg-amber-100 px-2 py-1 text-[9px] font-semibold text-amber-700">Préparer l&apos;AG →</span>
      </div>

      <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5">
        <Banknote size={13} className="shrink-0 text-red-600" />
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-semibold text-gray-900">640,00 € d’impayés à régulariser</p>
          <p className="truncate text-[9px] text-gray-600">2 copropriétaires concernés — relancez-les ou enregistrez les paiements.</p>
        </div>
        <span className="shrink-0 rounded-lg bg-red-600 px-2 py-1 text-[9px] font-semibold text-white">Gérer les impayés →</span>
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <p className="text-xs font-semibold text-gray-900">Exercice {ANNEE}</p>
          <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[9px] font-semibold text-blue-800">En cours</span>
        </div>
        <span className="flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2 py-1 text-[9px] font-medium text-gray-700">
          <Download size={10} /> Exporter en PDF
        </span>
      </div>

      <Resume />

      <div className="grid grid-cols-3 gap-2">
        {BUDGETS.map((budget) => <CarteBudget key={budget.libelle} budget={budget} />)}
      </div>

      <div className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white p-2.5">
        <span className="shrink-0 rounded-lg bg-blue-600 p-1.5 text-white"><HandCoins size={12} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold text-gray-900">Appels de fonds et encaissements</p>
          <p className="text-[10px] text-gray-600">Encaissé : 9 460,00 € · Reste à encaisser : 640,00 €</p>
          <div className="mt-1 h-1.5 rounded-full bg-blue-100">
            <div className="h-full w-[94%] rounded-full bg-blue-500" />
          </div>
        </div>
      </div>

      <p className="text-xs font-semibold text-gray-900">Situation à ce jour</p>
      <div className="grid grid-cols-3 gap-2">
        {SITUATION.map(({ titre, valeur, detail, icone: Icone, fond, couleur }) => (
          <div key={titre} className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white p-2">
            <span className={`shrink-0 rounded-lg p-1.5 text-white ${fond}`}><Icone size={12} /></span>
            <div className="min-w-0">
              <p className="text-[9px] font-medium text-gray-500">{titre}</p>
              <p className={`text-xs font-bold ${couleur}`}>{valeur}</p>
              <p className="truncate text-[9px] text-gray-600">{detail}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
