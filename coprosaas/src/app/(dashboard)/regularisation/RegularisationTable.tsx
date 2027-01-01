'use client';

import { useState } from 'react';
import { updateSoldeReprise, updateModeLigne } from './actions';
import Card from '@/components/ui/Card';
import { formatEuros } from '@/lib/utils';
import { libelleSolde, sensDuSolde, soldeDepuisSaisie, type SensSolde } from '@/lib/balance';
import { CheckCircle2, Clock, RefreshCw, TrendingDown, TrendingUp, Minus } from 'lucide-react';
import TermTooltip from '@/components/ui/TermTooltip';

type CoproEntry = {
  id?: string;
  nom: string | null;
  prenom: string | null;
  raison_sociale: string | null;
} | null;

type LigneRaw = {
  id: string;
  coproprietaire_id: string;
  montant_appele: number;
  montant_reel: number;
  solde_reprise: number;
  balance: number;
  mode: 'en_attente' | 'imputation' | 'remboursement';
  coproprietaires: CoproEntry | CoproEntry[];
};

interface Props {
  lignes: LigneRaw[];
  isCloture: boolean;
  isSyndic: boolean;
  canWrite: boolean;
  /** Fiches du copropriétaire connecté (plusieurs s'il en a plusieurs dans la copropriété). */
  currentCoproprietaireIds?: string[];
}

type Mode = 'en_attente' | 'imputation' | 'remboursement';

type Override = { soldeReprise?: number; mode?: Mode };

function ownerName(c: LigneRaw['coproprietaires']): string {
  const val = Array.isArray(c) ? c[0] : c;
  if (!val) return '—';
  return val.raison_sociale ?? (`${val.prenom ?? ''} ${val.nom ?? ''}`.trim() || '—');
}

// ── Solde coloré ──────────────────────────────────────────────────────────────
function BalanceCell({ balance, bold }: { balance: number; bold?: boolean }) {
  const sens = sensDuSolde(balance);

  return (
    <span className={`${bold ? 'text-base' : 'text-sm'} font-bold inline-flex items-center gap-1 whitespace-nowrap ${sens === 'avoir' ? 'text-green-700' : sens === 'du' ? 'text-red-600' : 'text-gray-500'}`}>
      {sens === 'avoir' && <TrendingDown size={13} />}
      {sens === 'du' && <TrendingUp size={13} />}
      {sens === 'solde' && <Minus size={13} />}
      {libelleSolde(balance)}
    </span>
  );
}

// ── Champ solde de reprise : sens + montant sans signe ────────────────────────
function SoldeInput({ nom, value, onSave }: {
  nom: string;
  value: number;
  onSave: (v: number) => Promise<boolean>;
}) {
  const [montant, setMontant] = useState(value === 0 ? '' : Math.abs(value).toString());
  const [sens, setSens] = useState<SensSolde>(value < 0 ? 'avoir' : 'du');
  const [saved, setSaved] = useState(value);
  const [saving, setSaving] = useState(false);

  const save = async (nextSens: SensSolde) => {
    const next = soldeDepuisSaisie(parseFloat(montant.replace(',', '.')), nextSens);
    if (next === saved) return;
    setSaving(true);
    if (await onSave(next)) setSaved(next);
    setSaving(false);
  };

  return (
    <span className="inline-flex items-center gap-1">
      <select
        value={sens}
        aria-label={`Sens du solde de reprise de ${nom}`}
        onChange={(e) => {
          const nextSens = e.target.value as SensSolde;
          setSens(nextSens);
          void save(nextSens);
        }}
        disabled={saving}
        className="min-h-8 text-xs border border-gray-200 rounded-lg px-1.5 py-1 bg-white focus:outline-none focus:ring-2 focus:ring-blue-300 disabled:opacity-50"
      >
        <option value="du">Doit</option>
        <option value="avoir">Avoir</option>
      </select>
      <input
        type="number"
        step="0.01"
        min="0"
        inputMode="decimal"
        value={montant}
        aria-label={`Montant du solde de reprise de ${nom}`}
        onChange={(e) => setMontant(e.target.value)}
        onBlur={() => void save(sens)}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        disabled={saving}
        placeholder="0"
        className="min-h-8 w-20 text-sm text-right border border-gray-200 rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-blue-300 disabled:opacity-50"
      />
    </span>
  );
}

// ── Sélecteur de mode ─────────────────────────────────────────────────────────
function ModePicker({ nom, value, onSave }: {
  nom: string;
  value: Mode;
  onSave: (v: Mode) => Promise<boolean>;
}) {
  const [saving, setSaving] = useState(false);

  const handleChange = async (newMode: Mode) => {
    setSaving(true);
    await onSave(newMode);
    setSaving(false);
  };

  return (
    <select
      value={value}
      aria-label={`Mode de règlement de ${nom}`}
      onChange={(e) => handleChange(e.target.value as Mode)}
      disabled={saving}
      className="min-h-8 text-xs border border-gray-200 rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-blue-300 disabled:opacity-50 bg-white"
    >
      <option value="en_attente">En attente</option>
      <option value="imputation">Imputé prochain appel</option>
      <option value="remboursement">Remboursement direct</option>
    </select>
  );
}

function ModeBadge({ mode }: { mode: Mode }) {
  if (mode === 'imputation') return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-purple-700 bg-purple-50 px-2 py-0.5 rounded-full">
      <RefreshCw size={11} /> Imputé prochain appel
    </span>
  );
  if (mode === 'remboursement') return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-green-700 bg-green-50 px-2 py-0.5 rounded-full">
      <CheckCircle2 size={11} /> Remboursement direct
    </span>
  );
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
      <Clock size={11} /> En attente
    </span>
  );
}

// ── Composant principal ───────────────────────────────────────────────────────
export default function RegularisationTable({ lignes, isCloture, isSyndic, canWrite, currentCoproprietaireIds = [] }: Props) {
  const canEdit = isSyndic && canWrite && !isCloture;

  // Copropriétaires ne voient que leurs propres lignes
  const displayedLignes = (!isSyndic && currentCoproprietaireIds.length > 0)
    ? lignes.filter((l) => currentCoproprietaireIds.includes(l.coproprietaire_id))
    : lignes;

  // Saisies locales en attente du serveur ; abandonnées dès que les lignes sont rechargées.
  const [local, setLocal] = useState<{ lignes: LigneRaw[]; values: Record<string, Override> }>({ lignes, values: {} });
  const [saveError, setSaveError] = useState('');
  if (local.lignes !== lignes) setLocal({ lignes, values: {} });
  const overrides = local.lignes === lignes ? local.values : {};

  const stateOf = (l: LigneRaw) => {
    const soldeReprise = overrides[l.id]?.soldeReprise ?? l.solde_reprise;
    return {
      soldeReprise,
      mode: overrides[l.id]?.mode ?? l.mode,
      balance: soldeReprise === l.solde_reprise ? l.balance : l.montant_reel - l.montant_appele + soldeReprise,
    };
  };

  const setOverride = (id: string, value: Override) => {
    setLocal((prev) => ({ ...prev, values: { ...prev.values, [id]: { ...prev.values[id], ...value } } }));
  };

  const save = async (id: string, value: Override, previous: Override, action: () => Promise<{ error?: string }>) => {
    setSaveError('');
    setOverride(id, value);
    let error: string | undefined;
    try {
      ({ error } = await action());
    } catch {
      error = 'Erreur réseau.';
    }
    if (!error) return true;
    setOverride(id, previous);
    setSaveError(`Enregistrement impossible : ${error}`);
    return false;
  };

  const saveReprise = (l: LigneRaw) => (v: number) =>
    save(l.id, { soldeReprise: v }, { soldeReprise: stateOf(l).soldeReprise }, () => updateSoldeReprise(l.id, v));
  const saveMode = (l: LigneRaw) => (mode: Mode) =>
    save(l.id, { mode }, { mode: stateOf(l).mode }, () => updateModeLigne(l.id, mode));

  const totals = {
    totalAppele: displayedLignes.reduce((s, l) => s + l.montant_appele, 0),
    totalReel: displayedLignes.reduce((s, l) => s + l.montant_reel, 0),
    totalBalance: displayedLignes.reduce((s, l) => s + stateOf(l).balance, 0),
  };

  const hasReprises = displayedLignes.some((l) => stateOf(l).soldeReprise !== 0);
  const showRepriseCol = hasReprises || canEdit;
  const hasRemboursement = displayedLignes.some((l) => {
    const state = stateOf(l);
    return state.mode === 'remboursement' && sensDuSolde(state.balance) === 'avoir';
  });

  // Carte personnalisée pour le copropriétaire : total de ses fiches
  const mesLignes = (!isSyndic && currentCoproprietaireIds.length > 0) ? displayedLignes : [];
  const myLigne = mesLignes.length > 0 ? {
    montant_appele: mesLignes.reduce((s, l) => s + l.montant_appele, 0),
    montant_reel: mesLignes.reduce((s, l) => s + l.montant_reel, 0),
  } : null;
  const myState = mesLignes.length > 0 ? {
    soldeReprise: mesLignes.reduce((s, l) => s + stateOf(l).soldeReprise, 0),
    balance: mesLignes.reduce((s, l) => s + stateOf(l).balance, 0),
    mode: mesLignes.some((l) => stateOf(l).mode === 'remboursement') ? 'remboursement' : stateOf(mesLignes[0]).mode,
  } : null;
  const mySens = myState ? sensDuSolde(myState.balance) : null;

  return (
    <>
      {/* Carte de solde personnalisée — copropriétaire uniquement */}
      {myLigne !== null && myState !== null && (
        <Card>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">Votre solde d’exercice</p>
              <p className={`text-3xl font-bold ${
                mySens === 'du' ? 'text-red-600' : mySens === 'avoir' ? 'text-green-700' : 'text-gray-900'
              }`}>
                {libelleSolde(myState.balance)}
              </p>
              <p className="text-sm text-gray-500 mt-1">
                {mySens === 'du'
                  ? 'Ce complément est ajouté à votre compte et figurera sur le prochain appel de fonds.'
                  : mySens === 'avoir'
                  ? myState.mode === 'remboursement'
                    ? 'Ce trop-perçu vous est remboursé par le syndic, déduction faite des sommes que vous devez encore.'
                    : 'Cet avoir sera déduit de votre prochain appel de fonds.'
                  : 'Vos provisions correspondaient exactement aux dépenses réelles.'}
              </p>
            </div>
            <div className="text-sm text-gray-500 space-y-1 shrink-0">
              <div className="flex justify-between gap-6">
                <span>Provisions appelées</span>
                <span className="font-medium text-gray-900">{formatEuros(myLigne.montant_appele)}</span>
              </div>
              <div className="flex justify-between gap-6">
                <span>Dépenses réelles</span>
                <span className="font-medium text-gray-900">{formatEuros(myLigne.montant_reel)}</span>
              </div>
              {myState.soldeReprise !== 0 && (
                <div className="flex justify-between gap-6">
                  <span>Solde de reprise</span>
                  <span className="font-medium text-gray-900">{libelleSolde(myState.soldeReprise)}</span>
                </div>
              )}
            </div>
          </div>
        </Card>
      )}
      {!isSyndic && currentCoproprietaireIds.length > 0 && myLigne === null && (
        <Card>
          <p className="text-sm text-gray-500 text-center py-2 italic">
            Votre fiche copropriétaire n’est pas rattachée à cet exercice. Contactez votre syndic.
          </p>
        </Card>
      )}

      {/* Note 1ère année — syndic uniquement */}
      {canEdit && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800 flex items-start gap-2">
          <span className="font-semibold shrink-0">1ère année ?</span>
          <span>
            Si vous venez d&apos;une autre gestion, saisissez le <strong>solde de reprise</strong>{' '}de chaque
            copropriétaire&nbsp;: <strong>Doit</strong> s&apos;il devait de l&apos;argent, <strong>Avoir</strong> s&apos;il avait une avance.
            Ne ressaisissez pas un solde déjà enregistré sur sa fiche&nbsp;: il serait compté deux fois.
            Vérifiez les reprises déjà saisies avant de clôturer.
          </span>
        </div>
      )}

      {saveError && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{saveError}</p>
      )}

      {canEdit && hasRemboursement && (
        <p className="text-sm text-gray-600">
          « Remboursement direct » : à la clôture, le trop-perçu compense d&apos;abord ce que le copropriétaire doit encore. Seul le reste est enregistré comme remboursé : effectuez ce virement.
        </p>
      )}

      {/* ── Table large écran — syndic uniquement (copropriétaire voit la carte personnalisée) ── */}
      {isSyndic && (
      <Card padding="none" className="hidden lg:block">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="text-left px-3 py-3 font-medium text-gray-500">Copropriétaire</th>
                <th className="text-right px-3 py-3 font-medium text-gray-500"><TermTooltip term="provisions">Provisions</TermTooltip></th>
                <th className="text-right px-3 py-3 font-medium text-gray-500">Dépenses</th>
                {showRepriseCol && (
                  <th className="text-right px-3 py-3 font-medium text-gray-500"><TermTooltip term="solde_reprise">Reprise</TermTooltip></th>
                )}
                <th className="text-right px-3 py-3 font-medium text-gray-500"><TermTooltip term="regularisation">Solde final</TermTooltip></th>
                <th className="text-left px-3 py-3 font-medium text-gray-500">Mode règlement</th>
              </tr>
            </thead>
            <tbody>
              {displayedLignes.map((l) => {
                const state = stateOf(l);
                const nom = ownerName(l.coproprietaires);
                return (
                  <tr key={l.id} className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                    <td className="px-3 py-3 font-medium text-gray-900 break-words">{nom}</td>
                    <td className="px-3 py-3 text-right text-gray-600 whitespace-nowrap">{formatEuros(l.montant_appele)}</td>
                    <td className="px-3 py-3 text-right text-gray-600 whitespace-nowrap">{formatEuros(l.montant_reel)}</td>
                    {showRepriseCol && (
                      <td className="px-3 py-3 text-right">
                        {canEdit ? (
                          <SoldeInput key={l.solde_reprise} nom={nom} value={l.solde_reprise} onSave={saveReprise(l)} />
                        ) : (
                          <span className={state.soldeReprise !== 0 ? 'font-medium text-gray-800' : 'text-gray-400'}>
                            {state.soldeReprise !== 0 ? libelleSolde(state.soldeReprise) : '—'}
                          </span>
                        )}
                      </td>
                    )}
                    <td className="px-3 py-3 text-right">
                      <BalanceCell balance={state.balance} />
                    </td>
                    <td className="px-3 py-3">
                      {canEdit ? (
                        <ModePicker nom={nom} value={state.mode} onSave={saveMode(l)} />
                      ) : (
                        <ModeBadge mode={state.mode} />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-gray-50 border-t-2 border-gray-200">
              <tr>
                <td className="px-3 py-3 font-semibold text-gray-700">Total</td>
                <td className="px-3 py-3 text-right font-semibold text-gray-700">{formatEuros(totals.totalAppele)}</td>
                <td className="px-3 py-3 text-right font-semibold text-gray-700">{formatEuros(totals.totalReel)}</td>
                {showRepriseCol && <td />}
                <td className="px-3 py-3 text-right">
                  <BalanceCell balance={totals.totalBalance} bold />
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>
      )}

      {/* ── Cartes mobile et tablette — syndic uniquement ── */}
      {isSyndic && (
      <div className="lg:hidden space-y-3">
        {displayedLignes.map((l) => {
          const state = stateOf(l);
          const nom = ownerName(l.coproprietaires);
          return (
            <Card key={l.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="font-semibold text-gray-900 break-words min-w-0">{nom}</p>
                <BalanceCell balance={state.balance} bold />
              </div>
              <div className="mt-3 space-y-1.5 text-sm">
                <div className="flex justify-between gap-3 text-gray-600">
                  <span><TermTooltip term="provisions">Provisions appelées</TermTooltip></span>
                  <span>{formatEuros(l.montant_appele)}</span>
                </div>
                <div className="flex justify-between gap-3 text-gray-600">
                  <span>Dépenses réelles</span>
                  <span>{formatEuros(l.montant_reel)}</span>
                </div>
                {showRepriseCol && (
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <span className="text-gray-600">Solde de reprise</span>
                    {canEdit ? (
                      <SoldeInput key={l.solde_reprise} nom={nom} value={l.solde_reprise} onSave={saveReprise(l)} />
                    ) : (
                      <span className="text-gray-600">
                        {state.soldeReprise !== 0 ? libelleSolde(state.soldeReprise) : '—'}
                      </span>
                    )}
                  </div>
                )}
              </div>
              <div className="mt-3 pt-3 border-t border-gray-100">
                {canEdit ? (
                  <ModePicker nom={nom} value={state.mode} onSave={saveMode(l)} />
                ) : (
                  <ModeBadge mode={state.mode} />
                )}
              </div>
            </Card>
          );
        })}
      </div>
      )}
    </>
  );
}
