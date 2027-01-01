// ============================================================
// Client Component : Vote par coproprietaire pour une resolution
// Modes : designation (cartes) | standard (boutons pour/contre)
// Affiche le resultat confirme apres enregistrement
// ============================================================
'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import Button from '@/components/ui/Button';
import { Save, SkipForward, Plus, Trash2, CheckCircle2, Pencil, Users, AlertTriangle } from 'lucide-react';
import { formatEuros, TYPES_RESOLUTION } from '@/lib/utils';
import {
  assimilerDefaillants, buildVotingContext, decompter, estAmendee, evaluerTour, toMajorite, MAJORITE_LABELS,
  type ProjetResolution, type ResultatVote,
} from '@/lib/ag-votes';
import CategorieSelect from '../CategorieSelect';

type Vote = 'pour' | 'contre' | 'abstention';

interface Copro { id: string; nom: string; prenom: string; }
interface Presence { coproprietaire_id: string; statut: string; represente_par_id: string | null; represente_par_nom?: string | null; }
interface VoteCopro { coproprietaire_id: string; vote: Vote; }

interface VoteParCoproProps {
  agId: string;
  resolutionId: string;
  resolutionStatut: string;
  majorite: string | null;
  typeResolution?: string | null;
  tantiemesMap: Record<string, number>;
  totalTantiemes: number;
  initialVotes: VoteCopro[];
  initialResultat?: ResultatVote | null;
  /** Participants seulement : présents, représentés et votants par correspondance. */
  presences: Presence[];
  coproprietaires: Copro[];
  canEdit: boolean;
  designationResultats?: { id: string; nom: string; prenom: string }[] | null;
  initialBudgetPostes?: {
    libelle: string;
    montant: number;
    categorie?: string | null;
    repartition_type?: 'generale' | 'groupe' | null;
    repartition_cible?: string | null;
  }[] | null;
  initialFondsTravaux?: number | null;
  initialDateFinMandat?: string | null;
}

const VOTE_OPTIONS: { value: Vote; label: string; activeClass: string }[] = [
  { value: 'pour',       label: 'POUR',   activeClass: 'bg-green-100 border-green-300 text-green-700' },
  { value: 'contre',     label: 'CONTRE', activeClass: 'bg-red-100 border-red-300 text-red-700' },
  { value: 'abstention', label: 'ABST.',  activeClass: 'bg-gray-200 border-gray-300 text-gray-600' },
];

export default function VoteParCopro({
  agId,
  resolutionId,
  resolutionStatut,
  majorite,
  typeResolution,
  tantiemesMap,
  totalTantiemes,
  initialVotes,
  initialResultat,
  presences,
  coproprietaires,
  canEdit,
  designationResultats,
  initialBudgetPostes,
  initialFondsTravaux,
  initialDateFinMandat,
}: VoteParCoproProps) {
  const router = useRouter();

  const typeConfig      = typeResolution ? (TYPES_RESOLUTION[typeResolution] ?? null) : null;
  const isDesignation   = typeConfig?.designation === true;
  const isMultiple      = typeConfig?.multiple === true;
  const isOptional      = typeConfig?.optional === true;
  const hasBudget       = typeConfig?.hasBudget === true;
  const hasFondsTravaux = typeConfig?.hasFondsTravaux === true;
  const isCalendrier    = typeResolution === 'calendrier_financement';

  // Après un second vote, la première grille reprend le premier tour et non le vote final.
  const [votes, setVotes] = useState<Record<string, Vote | null>>(() => {
    const source = initialResultat && initialResultat.tours.length > 1
      ? initialResultat.tours[0].votants.map((v) => ({ coproprietaire_id: v.id, vote: v.vote }))
      : initialVotes;
    // Les correspondants écartés après un amendement avaient voté « pour ».
    const assimiles = new Set((initialResultat?.assimiles ?? []).map((v) => v.id));
    return Object.fromEntries(presences.map((p) => [
      p.coproprietaire_id,
      source.find((v) => v.coproprietaire_id === p.coproprietaire_id)?.vote
        ?? (assimiles.has(p.coproprietaire_id) ? 'pour' : null),
    ]));
  });
  const [secondVotes, setSecondVotes] = useState<Record<string, Vote | null>>(() =>
    Object.fromEntries((initialResultat?.tours[1]?.votants ?? []).map((v) => [v.id, v.vote]))
  );

  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    (designationResultats ?? []).map((d) => d.id)
  );
  const [autreTexte, setAutreTexte] = useState<string>(() => {
    const a = (designationResultats ?? []).find((d) => d.id === '__autre__');
    return a ? `${a.prenom} ${a.nom}`.trim() : '';
  });
  const isSyndic = typeResolution === 'designation_syndic';

  const [budgetPostes, setBudgetPostes] = useState<{
    libelle: string;
    montant: string;
    categorie: string;
    repartition_type: 'generale' | 'groupe';
    repartition_cible: string;
  }[]>(() =>
    (initialBudgetPostes ?? []).map((p) => ({
      libelle: p.libelle,
      montant: String(p.montant),
      categorie: p.categorie ?? 'autre',
      repartition_type: p.repartition_type === 'groupe' ? 'groupe' : 'generale',
      repartition_cible: p.repartition_cible ?? '',
    }))
  );

  const [fondsTravaux, setFondsTravaux] = useState(
    initialFondsTravaux != null ? String(initialFondsTravaux) : ''
  );

  const [echeancierDates, setEcheancierDates] = useState<string[]>(() => {
    if (!isCalendrier) return [];
    return (initialBudgetPostes ?? []).map((p) => p.libelle);
  });

  const defaultDateFinMandat = (() => {
    const n1 = new Date().getFullYear() + 1;
    return `${n1}-12-31`;
  })();
  const [dateFinMandat, setDateFinMandat] = useState<string>(
    initialDateFinMandat ?? defaultDateFinMandat
  );

  // Champs renvoyés par le serveur, affichés sans attendre le rafraîchissement de la page.
  const [champs, setChamps] = useState<{
    statut?: string;
    voix_pour?: number;
    voix_contre?: number;
    voix_abstention?: number;
    resultat?: ResultatVote | null;
    designation_resultats?: { id: string; nom: string; prenom: string }[] | null;
    date_fin_mandat?: string | null;
    budget_postes?: { libelle: string; montant: number }[] | null;
    fonds_travaux_montant?: number | null;
  }>({});

  const [dirty,   setDirty]   = useState(false);
  const [saving,  setSaving]  = useState(false);
  // "saved" : affiche le panneau de resultat confirme
  const [saved,   setSaved]   = useState(
    resolutionStatut === 'approuvee' || resolutionStatut === 'refusee' || resolutionStatut === 'reportee'
  );

  // -- Règles de majorité (les mêmes que côté serveur) --
  const voting = buildVotingContext([
    ...Object.entries(tantiemesMap).map(([coproprietaire_id, tantiemes]) => ({ coproprietaire_id, tantiemes })),
    { coproprietaire_id: null, tantiemes: totalTantiemes - Object.values(tantiemesMap).reduce((s, t) => s + t, 0) },
  ]);
  const saisis = (v: Record<string, Vote | null>) => Object.fromEntries(
    presences.flatMap((p) => (v[p.coproprietaire_id] ? [[p.coproprietaire_id, v[p.coproprietaire_id] as Vote]] : [])),
  );
  const complet = (v: Record<string, Vote | null>) => presences.every((p) => v[p.coproprietaire_id]);
  const majoriteResolution = toMajorite(majorite);
  const allVoted = complet(votes);

  // Projet convoqué (mémorisé s'il a déjà été amendé) comparé à la saisie en séance.
  const projet: ProjetResolution = initialResultat?.projet ?? {
    budget_postes: initialBudgetPostes ?? null,
    fonds_travaux_montant: initialFondsTravaux ?? null,
  };
  const amendee = estAmendee(projet, {
    budget_postes: isCalendrier
      ? echeancierDates.filter((d) => d.trim()).map((libelle) => ({ libelle, montant: 0 }))
      : hasBudget
        ? budgetPostes.filter((p) => p.libelle.trim()).map((p) => ({ ...p, montant: parseFloat(p.montant) || 0 }))
        : initialBudgetPostes ?? null,
    fonds_travaux_montant: hasFondsTravaux
      ? (fondsTravaux === '' ? null : Number(fondsTravaux))
      : initialFondsTravaux ?? null,
  });
  const comptes = (v: Record<string, Vote | null>) => (amendee ? assimilerDefaillants(saisis(v), presences).votes : saisis(v));
  const correspondantsEcartes = amendee ? assimilerDefaillants(saisis(votes), presences).assimiles : [];

  const premierTour = evaluerTour(majoriteResolution, decompter(comptes(votes), voting), voting);
  const secondRequis = allVoted ? premierTour.secondVote : null;
  const pret = allVoted && (!secondRequis || complet(secondVotes));
  const adoptePrevu = !pret ? null
    : secondRequis ? evaluerTour(secondRequis, decompter(comptes(secondVotes), voting), voting).adopte : premierTour.adopte;

  // -- Helpers --
  const getName = (id: string) => {
    const c = coproprietaires.find((x) => x.id === id);
    return c ? `${c.prenom} ${c.nom}` : '?';
  };

  const handleVote = (coproId: string, vote: Vote) => {
    if (!canEdit) return;
    setVotes((p) => ({ ...p, [coproId]: p[coproId] === vote ? null : vote }));
    setDirty(true);
    setSaved(false);
  };

  const toggleDesignation = (id: string) => {
    if (!canEdit) return;
    setSelectedIds((p) => isMultiple
      ? (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])
      : (p.includes(id) ? [] : [id])
    );
    setDirty(true);
    setSaved(false);
  };

  const calcTantiemes = (voteFilter: Vote) => decompter(comptes(votes), voting)[voteFilter];

  // -- Enregistrement --
  const envoyer = async (body: Record<string, unknown>) => {
    setSaving(true);
    try {
      const res = await fetch(`/api/ag/${agId}/resolutions/${resolutionId}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.message ?? "Erreur lors de l'enregistrement du vote. Veuillez réessayer.");
        return;
      }
      setChamps(json.champs ?? {});
      setDirty(false);
      setSaved(true);
      router.refresh();
    } catch {
      toast.error('Erreur réseau. Le vote n\'a pas été enregistré.');
    } finally {
      setSaving(false);
    }
  };

  const handleSave = () => envoyer({
    votes: saisis(votes),
    secondVotes: secondRequis ? saisis(secondVotes) : null,
    ...(isDesignation ? { designations: selectedIds, autreNom: autreTexte.trim(), dateFinMandat } : {}),
    ...(hasBudget ? { budgetPostes } : {}),
    ...(hasFondsTravaux ? { fondsTravaux } : {}),
    ...(isCalendrier ? { echeancierDates: echeancierDates.filter((d) => d.trim()) } : {}),
  });

  const handleSkip = () => {
    if (!confirm('Passer cette résolution ? Elle sera marquée comme reportée.')) return;
    envoyer({ reporter: true });
  };

  const secondVote = secondRequis && (
    <div className="border border-amber-300 bg-amber-50 rounded-lg overflow-hidden">
      <div className="px-3 py-2 text-xs text-amber-900 flex items-start gap-2">
        <AlertTriangle size={13} className="shrink-0 mt-0.5 text-amber-700" />
        <div className="flex-1">
          <p className="font-semibold">Second vote immédiat obligatoire — {MAJORITE_LABELS[secondRequis]}</p>
          <p className="text-amber-800">Le premier vote n&apos;atteint pas la majorité requise mais ouvre droit à un second vote.</p>
        </div>
        {canEdit && (
          <button type="button"
            onClick={() => { setSecondVotes(saisis(votes)); setDirty(true); setSaved(false); }}
            className="shrink-0 underline text-amber-800 hover:text-amber-900">
            Reprendre le premier vote
          </button>
        )}
      </div>
      <div className="divide-y divide-amber-100 bg-white max-h-48 overflow-y-auto">
        {presences.map((p) => (
          <div key={p.coproprietaire_id} className="flex items-center justify-between gap-2 px-3 py-1.5">
            <span className="text-xs text-gray-700 truncate">{getName(p.coproprietaire_id)}</span>
            <div className="flex items-center gap-1 shrink-0">
              {VOTE_OPTIONS.map((opt) => (
                <button key={opt.value} type="button" disabled={!canEdit}
                  onClick={() => {
                    setSecondVotes((prev) => ({ ...prev, [p.coproprietaire_id]: opt.value }));
                    setDirty(true);
                    setSaved(false);
                  }}
                  className={`px-2 py-1.5 text-[11px] font-semibold rounded border transition-colors ${
                    secondVotes[p.coproprietaire_id] === opt.value ? opt.activeClass : 'bg-white border-gray-200 text-gray-400 hover:border-gray-300'
                  }`}>
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  if (presences.length === 0) {
    return <p className="mt-2 text-xs text-gray-400 italic">Aucun copropriétaire participant enregistré.</p>;
  }

  // ==============================================================
  // PANNEAU RESULTAT (apres enregistrement ou resolution deja votee)
  // ==============================================================
  const effectiveStatut = champs.statut ?? resolutionStatut;
  const effectiveResultat = champs.resultat !== undefined ? champs.resultat : (initialResultat ?? null);
  const dernierTour = effectiveResultat?.tours[effectiveResultat.tours.length - 1] ?? null;
  const effectiveDesignationResultats = champs.designation_resultats ?? (designationResultats ?? []);
  const effectiveBudgetPostes = champs.budget_postes ?? (initialBudgetPostes ?? []);
  const effectiveFondsTravaux = champs.fonds_travaux_montant !== undefined ? champs.fonds_travaux_montant : initialFondsTravaux;
  const effectiveDateFinMandat = champs.date_fin_mandat !== undefined ? champs.date_fin_mandat : (initialDateFinMandat ?? null);
  const isApproved = effectiveStatut === 'approuvee';
  const isRefused  = effectiveStatut === 'refusee';
  const isReported = effectiveStatut === 'reportee';

  if (saved && !dirty && (isApproved || isRefused || isReported)) {
    return (
      <div className={`mt-3 rounded-xl border px-4 py-3 flex items-start justify-between gap-3 ${
        isApproved ? 'bg-green-50 border-green-200'
        : isRefused ? 'bg-red-50 border-red-200'
        : 'bg-gray-50 border-gray-200'
      }`}>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={15} className={isApproved ? 'text-green-600' : isRefused ? 'text-red-500' : 'text-gray-400'} />
            <span className={`text-sm font-semibold ${isApproved ? 'text-green-700' : isRefused ? 'text-red-600' : 'text-gray-600'}`}>
              {isApproved ? 'Résolution approuvée' : isRefused ? 'Résolution refusée' : 'Résolution reportée'}
            </span>
          </div>

          {/* Designation result */}
          {isDesignation && isApproved && effectiveDesignationResultats.length > 0 && (
            <p className="text-xs text-gray-700 mt-1.5 flex items-center gap-1.5">
              <Users size={11} className="shrink-0" />
              <span>
                <span className="font-medium">Désigné{effectiveDesignationResultats.length > 1 ? 's' : ''} :</span>{' '}
                {effectiveDesignationResultats.map((d) => `${d.prenom} ${d.nom}`.trim()).join(', ')}
              </span>
            </p>
          )}

          {/* Date fin de mandat syndic */}
          {isSyndic && effectiveDateFinMandat && (
            <p className="text-xs text-gray-700 mt-1">
              <span className="font-medium">Fin de mandat :</span>{' '}
              {new Date(effectiveDateFinMandat + 'T00:00:00').toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })}
            </p>
          )}

          {/* Budget result */}
          {hasBudget && effectiveBudgetPostes.length > 0 && (
            <p className="text-xs text-gray-700 mt-1.5">
              <span className="font-medium">Budget voté :</span>{' '}
              {formatEuros(effectiveBudgetPostes.reduce((s, p) => s + p.montant, 0))}
              {' '}<span className="text-gray-400">({effectiveBudgetPostes.length} poste{effectiveBudgetPostes.length > 1 ? 's' : ''})</span>
            </p>
          )}

          {/* Fonds travaux result */}
          {hasFondsTravaux && effectiveFondsTravaux != null && (
            <p className="text-xs text-gray-700 mt-1.5">
              <span className="font-medium">Cotisation fonds de travaux :</span> {formatEuros(effectiveFondsTravaux)}
            </p>
          )}

          {/* Calendrier de financement result */}
          {isCalendrier && effectiveBudgetPostes.length > 0 && (
            <p className="text-xs text-gray-700 mt-1.5">
              <span className="font-medium">Dates d&apos;appel de fonds :</span>{' '}
              {effectiveBudgetPostes.map((p, i) => (
                <span key={i} className="inline-block mr-2">
                  {new Date(p.libelle + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}
                </span>
              ))}
            </p>
          )}

          {/* Vote counts (non-designation) */}
          {!isDesignation && !isReported && (
            <div className="flex items-center gap-3 text-xs text-gray-500 mt-1.5">
              <span className="text-green-600 font-medium">Pour : {dernierTour?.decompte.pour ?? calcTantiemes('pour')} tant.</span>
              <span className="text-red-500 font-medium">Contre : {dernierTour?.decompte.contre ?? calcTantiemes('contre')} tant.</span>
              <span>Abst. : {dernierTour?.decompte.abstention ?? calcTantiemes('abstention')} tant.</span>
            </div>
          )}
          {!isReported && (effectiveResultat?.assimiles?.length ?? 0) > 0 && (
            <p className="text-xs text-amber-800 mt-1">
              Résolution amendée : vote « pour » par correspondance non compté pour {effectiveResultat!.assimiles!.map((v) => v.nom).join(', ')}.
            </p>
          )}
          {!isReported && dernierTour && (effectiveResultat?.tours.length ?? 0) > 1 && (
            <p className="text-xs text-gray-500 mt-1">Second vote immédiat : {MAJORITE_LABELS[dernierTour.majorite]}</p>
          )}
        </div>

        {canEdit && (
          <button onClick={() => setSaved(false)} className="flex items-center gap-1 text-xs text-gray-500 hover:text-gray-700 font-medium shrink-0 mt-0.5">
            <Pencil size={12} /> Modifier
          </button>
        )}
      </div>
    );
  }

  // ==============================================================
  // MODE DESIGNATION — liste compacte + votes pour/contre/abst
  // ==============================================================
  if (isDesignation) {
    const pourCountD       = Object.values(votes).filter((v) => v === 'pour').length;
    const contreCountD     = Object.values(votes).filter((v) => v === 'contre').length;
    const abstentionCountD = Object.values(votes).filter((v) => v === 'abstention').length;
    const votesCountD      = pourCountD + contreCountD + abstentionCountD;

    const tantPourLiveD   = calcTantiemes('pour');
    const tantContreLiveD = calcTantiemes('contre');
    const tantAbstLiveD   = calcTantiemes('abstention');

    return (
      <div className="mt-3 border border-gray-200 rounded-xl overflow-hidden">
        {/* En-tête désignation */}
        <div className="px-3 py-2 bg-indigo-50 border-b border-indigo-100 text-xs font-semibold text-indigo-700 flex items-center gap-2">
          <Users size={12} />
          {isSyndic
            ? 'Désigner un syndic (copropriétaire ou extérieur)'
            : (isMultiple ? 'Désigner un ou plusieurs copropriétaires parmi les présents' : 'Désigner un copropriétaire parmi les présents')}
        </div>

        {/* Liste compacte de désignation */}
        <div className="divide-y divide-gray-100 max-h-56 overflow-y-auto">
          {isSyndic ? presences.map((p) => {
            const isSelected = selectedIds.includes(p.coproprietaire_id);
            return (
              <button
                key={p.coproprietaire_id}
                type="button"
                disabled={!canEdit}
                onClick={() => toggleDesignation(p.coproprietaire_id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors focus:outline-none ${
                  isSelected ? 'bg-indigo-50' : 'bg-white hover:bg-gray-50'
                } ${canEdit ? 'cursor-pointer' : 'cursor-default'}`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <div className={`w-3.5 h-3.5 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${
                    isSelected ? 'bg-indigo-600 border-indigo-600' : 'border-gray-300 bg-white'
                  }`}>
                    {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                  </div>
                  <span className="text-xs font-medium text-gray-800 truncate">{getName(p.coproprietaire_id)}</span>
                  {p.statut === 'represente' && (p.represente_par_id || p.represente_par_nom) && (
                    <span className="text-[10px] text-blue-500 shrink-0">↳ {p.represente_par_id ? getName(p.represente_par_id) : p.represente_par_nom}</span>
                  )}
                </div>
                <span className="text-[10px] text-gray-400 shrink-0">{tantiemesMap[p.coproprietaire_id] ?? 0} t.</span>
              </button>
            );
          }) : coproprietaires.filter((c) => presences.some((p) => p.coproprietaire_id === c.id)).map((c) => {
            const isSelected = selectedIds.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                disabled={!canEdit}
                onClick={() => toggleDesignation(c.id)}
                className={`w-full flex items-center gap-2 px-3 py-1.5 text-left transition-colors focus:outline-none ${
                  isSelected ? 'bg-indigo-50' : 'bg-white hover:bg-gray-50'
                } ${canEdit ? 'cursor-pointer' : 'cursor-default'}`}
              >
                <div className={`w-3.5 h-3.5 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${
                  isSelected ? 'bg-indigo-600 border-indigo-600' : 'border-gray-300 bg-white'
                }`}>
                  {isSelected && <div className="w-1.5 h-1.5 rounded-sm bg-white" />}
                </div>
                <span className="text-xs font-medium text-gray-800 truncate">{c.prenom} {c.nom}</span>
              </button>
            );
          })}

          {/* Option Autre (syndic uniquement) */}
          {isSyndic && (() => {
            const isSelected = selectedIds.includes('__autre__');
            return (
              <div className={`px-3 py-2 flex items-center gap-2 ${isSelected ? 'bg-indigo-50' : 'bg-white'}`}>
                <button type="button" disabled={!canEdit}
                  onClick={() => { toggleDesignation('__autre__'); }}
                  className={`flex items-center gap-2 min-w-0 flex-shrink-0 ${canEdit ? 'cursor-pointer' : 'cursor-default'}`}>
                  <div className={`w-3.5 h-3.5 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${
                    isSelected ? 'bg-indigo-600 border-indigo-600' : 'border-gray-300 bg-white'
                  }`}>
                    {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                  </div>
                  <span className="text-xs font-medium text-gray-800">Autre (extérieur)</span>
                </button>
                {isSelected && (
                  <input
                    type="text"
                    value={autreTexte}
                    onChange={(e) => { setAutreTexte(e.target.value); setDirty(true); }}
                    placeholder="Nom du syndic extérieur..."
                    className="flex-1 text-xs rounded-md border border-indigo-300 bg-white px-2 py-1 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                    autoFocus
                  />
                )}
              </div>
            );
          })()}
        </div>

        {/* Section votes pour / contre / abstention */}
        <div className="border-t border-gray-200 bg-gray-50">
          <div className="px-3 py-1.5 text-[10px] font-semibold text-gray-500 uppercase tracking-wide border-b border-gray-100">
            Votes des présents
          </div>
          <div className="divide-y divide-gray-100 max-h-48 overflow-y-auto">
            {presences.map((p) => {
              const current = votes[p.coproprietaire_id] ?? null;
              return (
                <div key={p.coproprietaire_id}
                  className="flex items-center justify-between gap-2 px-3 py-1.5 hover:bg-white">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs text-gray-700 truncate">{getName(p.coproprietaire_id)}</span>
                    <span className="text-[10px] text-gray-400 shrink-0">{tantiemesMap[p.coproprietaire_id] ?? 0} t.</span>
                    {p.statut === 'represente' && (p.represente_par_id || p.represente_par_nom) && (
                      <span className="text-[10px] text-blue-500 shrink-0">↳ {p.represente_par_id ? getName(p.represente_par_id) : p.represente_par_nom}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {VOTE_OPTIONS.map((opt) => (
                      <button key={opt.value} type="button" disabled={!canEdit}
                        onClick={() => handleVote(p.coproprietaire_id, opt.value)}
                        className={`px-2 py-1.5 text-[11px] font-semibold rounded border transition-colors ${
                          current === opt.value ? opt.activeClass : 'bg-white border-gray-200 text-gray-400 hover:border-gray-300'
                        } ${canEdit ? 'cursor-pointer' : 'cursor-default'}`}>
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Barre progression + récap votes */}
          {presences.length > 0 && (
            <div className="px-3 py-1.5 border-t border-gray-100 flex items-center gap-2 text-[10px] text-gray-500">
              <div className="flex-1 bg-gray-200 rounded-full h-1">
                <div className="bg-blue-400 h-1 rounded-full transition-all" style={{ width: `${Math.round((votesCountD / presences.length) * 100)}%` }} />
              </div>
              <span>{votesCountD}/{presences.length} ont voté</span>
              <span className="text-green-600 font-medium">{tantPourLiveD} t. POUR</span>
              <span className="text-red-500 font-medium">{tantContreLiveD} t. CONTRE</span>
              {tantAbstLiveD > 0 && <span>{tantAbstLiveD} t. ABST.</span>}
            </div>
          )}
        </div>

        {/* Date de fin de mandat — syndic uniquement */}
        {isSyndic && (
          <div className="border-t border-gray-100 px-3 py-2 bg-white flex items-center gap-3 flex-wrap">
            <label className="text-xs font-medium text-gray-700 shrink-0">
              Fin de mandat
            </label>
            <input
              type="date"
              value={dateFinMandat}
              min={new Date().toISOString().slice(0, 10)}
              max={`${new Date().getFullYear() + 3}-12-31`}
              onChange={(e) => { setDateFinMandat(e.target.value); setDirty(true); }}
              disabled={!canEdit}
              className="text-xs border border-gray-300 rounded-md px-2 py-1 focus:outline-none focus:ring-2 focus:ring-indigo-300 disabled:bg-gray-50 disabled:text-gray-400"
            />
            <span className="text-[11px] text-gray-400">Max. 3 ans — par défaut 31/12 de l&apos;année suivante</span>
          </div>
        )}

        {secondVote && <div className="border-t border-gray-100 p-2.5 bg-white">{secondVote}</div>}

        {/* Actions */}
        {canEdit && (
          <div className="border-t border-gray-100 px-3 py-2 bg-white flex items-center gap-2 flex-wrap">
            {(() => {
              const hasValidDesignation =
                selectedIds.length > 0 &&
                (!selectedIds.includes('__autre__') || autreTexte.trim().length > 0);
              return (
                <Button
                  size="sm"
                  onClick={handleSave}
                  loading={saving}
                  disabled={!hasValidDesignation || !pret}
                  title={
                    !hasValidDesignation
                      ? 'Sélectionnez au moins une personne'
                      : !pret
                      ? 'Saisissez le vote de chaque participant'
                      : undefined
                  }
                >
                  <Save size={12} /> Enregistrer la désignation
                </Button>
              );
            })()}
            {isOptional && (
              <Button size="sm" variant="secondary" onClick={handleSkip} loading={saving}>
                <SkipForward size={12} /> Passer
              </Button>
            )}
            {selectedIds.length > 0 && (
              <span className="text-xs text-indigo-600 font-medium">
                {selectedIds.length} sélectionné{selectedIds.length > 1 ? 's' : ''}
              </span>
            )}
            {adoptePrevu === false && (
              <span className="text-xs text-red-600 font-medium">La désignation serait rejetée</span>
            )}
          </div>
        )}
      </div>
    );
  }
  // MODE VOTE STANDARD
  // ==============================================================
  const pourCount       = Object.values(votes).filter((v) => v === 'pour').length;
  const contreCount     = Object.values(votes).filter((v) => v === 'contre').length;
  const abstentionCount = Object.values(votes).filter((v) => v === 'abstention').length;
  const votesCount      = pourCount + contreCount + abstentionCount;

  const tantPourLive   = calcTantiemes('pour');
  const tantContreLive = calcTantiemes('contre');
  const tantAbstLive   = calcTantiemes('abstention');

  return (
    <div className="mt-3 space-y-2">

      {/* Fonds de travaux */}
      {hasFondsTravaux && canEdit && (
        <div className="border border-amber-200 rounded-xl p-3 bg-amber-50">
          <label className="block text-xs font-semibold text-amber-800 mb-1.5">
            Montant de la cotisation fonds de travaux (EUR)
          </label>
          <input type="number" min="0" step="0.01"
            value={fondsTravaux}
            onChange={(e) => { setFondsTravaux(e.target.value); setDirty(true); setSaved(false); }}
            className="w-40 text-sm rounded-lg border border-amber-300 bg-white px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-amber-500"
            placeholder="0.00" />
        </div>
      )}

      {/* Postes budgetaires */}
      {hasBudget && canEdit && (
        <div className="border border-indigo-200 rounded-xl p-3 bg-indigo-50">
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-semibold text-indigo-800">
              Postes du budget{typeConfig?.optional ? ' (optionnel)' : ''}
            </label>
            <button type="button"
              onClick={() => {
                setBudgetPostes((p) => [...p, {
                  libelle: '',
                  montant: '',
                  categorie: 'autre',
                  repartition_type: 'generale',
                  repartition_cible: '',
                }]);
                setDirty(true);
                setSaved(false);
              }}
              className="text-xs text-indigo-600 hover:text-indigo-800 font-medium flex items-center gap-1">
              <Plus size={12} /> Ajouter
            </button>
          </div>
          <div className="space-y-1.5">
            {budgetPostes.length === 0 && (
              <p className="text-xs text-indigo-400 text-center py-1">Aucun poste</p>
            )}
            {budgetPostes.map((p, i) => (
              <div key={i} className="grid grid-cols-[minmax(0,1fr)_6rem_auto] sm:grid-cols-[minmax(0,1fr)_8rem_6rem_auto] gap-1.5 items-center">
                <input type="text" placeholder="Libellé du poste" value={p.libelle}
                  onChange={(e) => { setBudgetPostes((prev) => prev.map((x, idx) => idx === i ? { ...x, libelle: e.target.value } : x)); setDirty(true); setSaved(false); }}
                  className="col-span-3 sm:col-span-1 text-xs rounded-lg border border-indigo-200 bg-white px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                <CategorieSelect value={p.categorie}
                  onChange={(categorie) => { setBudgetPostes((prev) => prev.map((x, idx) => idx === i ? { ...x, categorie } : x)); setDirty(true); setSaved(false); }}
                  className="w-full text-xs rounded-lg border border-indigo-200 bg-white px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                <input type="number" placeholder="0.00" min="0" step="0.01" value={p.montant}
                  onChange={(e) => { setBudgetPostes((prev) => prev.map((x, idx) => idx === i ? { ...x, montant: e.target.value } : x)); setDirty(true); setSaved(false); }}
                  className="w-full text-xs rounded-lg border border-indigo-200 bg-white px-2 py-1.5 text-right focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                <button type="button"
                  aria-label="Supprimer le poste"
                  onClick={() => { setBudgetPostes((prev) => prev.filter((_, idx) => idx !== i)); setDirty(true); setSaved(false); }}
                  className="inline-flex h-8 w-8 items-center justify-center text-indigo-400 hover:text-red-500 transition-colors">
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            {budgetPostes.length > 0 && (
              <div className="text-right text-xs font-bold text-indigo-700 pt-1 border-t border-indigo-100">
                Total : {formatEuros(budgetPostes.reduce((s, p) => s + (parseFloat(p.montant) || 0), 0))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Calendrier de financement — dates d'appel de fonds */}
      {isCalendrier && canEdit && (
        <div className="border border-green-200 rounded-xl p-3 bg-green-50">
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-semibold text-green-800">
              Dates d&apos;appel de fonds <span className="text-red-500">*</span>
              <span className="text-gray-400 font-normal ml-1">(minimum 1 date)</span>
            </label>
            <button type="button"
              onClick={() => { setEcheancierDates((d) => [...d, '']); setDirty(true); setSaved(false); }}
              className="text-xs text-green-600 hover:text-green-800 font-medium flex items-center gap-1">
              <Plus size={12} /> Ajouter une date
            </button>
          </div>
          <div className="space-y-1.5">
            {echeancierDates.map((date, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="text-xs text-gray-500 w-20 shrink-0">Versement {i + 1}</span>
                <input type="date" value={date}
                  onChange={(e) => {
                    setEcheancierDates((d) => d.map((x, idx) => idx === i ? e.target.value : x));
                    setDirty(true);
                    setSaved(false);
                  }}
                  className="flex-1 text-xs rounded-lg border border-green-200 bg-white px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-green-500" />
                {echeancierDates.length > 1 && (
                  <button type="button"
                    onClick={() => { setEcheancierDates((d) => d.filter((_, idx) => idx !== i)); setDirty(true); setSaved(false); }}
                    className="p-1 text-green-400 hover:text-red-500 transition-colors">
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))}
            {echeancierDates.length === 0 && (
              <p className="text-xs text-green-400 text-center py-1">Aucune date — ajoutez au moins une date</p>
            )}
          </div>
        </div>
      )}

      {/* Progression du vote */}
      {presences.length > 0 && (
        <div className="flex items-center gap-2 text-xs text-gray-500 px-1">
          <div className="flex-1 bg-gray-100 rounded-full h-1.5">
            <div className="bg-blue-400 h-1.5 rounded-full transition-all" style={{ width: `${presences.length > 0 ? Math.round((votesCount / presences.length) * 100) : 0}%` }} />
          </div>
          <span>{votesCount}/{presences.length} ont voté</span>
        </div>
      )}

      {/* Grille de vote */}
      <div className="border border-gray-200 rounded-xl overflow-hidden">
        <div className="divide-y divide-gray-100">
          {presences.map((p) => {
            const current = votes[p.coproprietaire_id] ?? null;
            return (
              <div key={p.coproprietaire_id}
                className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-gray-50">
                <div className="min-w-0 flex items-baseline gap-1.5 flex-wrap">
                  <span className="text-sm text-gray-800 font-medium">{getName(p.coproprietaire_id)}</span>
                  <span className="text-[11px] text-gray-400 shrink-0">{tantiemesMap[p.coproprietaire_id] ?? 0} tant.</span>
                    {p.statut === 'represente' && (p.represente_par_id || p.represente_par_nom) && (
                      <span className="text-xs text-blue-500 shrink-0">(Repr. par {p.represente_par_id ? getName(p.represente_par_id) : p.represente_par_nom})</span>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {VOTE_OPTIONS.map((opt) => (
                    <button key={opt.value} type="button" disabled={!canEdit}
                      onClick={() => handleVote(p.coproprietaire_id, opt.value)}
                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-md border transition-colors ${
                        current === opt.value ? opt.activeClass : 'bg-white border-gray-200 text-gray-400 hover:border-gray-300'
                      } ${canEdit ? 'cursor-pointer' : 'cursor-default'}`}>
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {/* Barre basse */}
        <div className="border-t border-gray-100 px-3 py-2 bg-gray-50 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
              <span>Pour : <strong className="text-green-700">{tantPourLive}</strong> tant. ({pourCount})</span>
              <span>Contre : <strong className="text-red-600">{tantContreLive}</strong> tant. ({contreCount})</span>
              <span>Abst. : {tantAbstLive} tant. ({abstentionCount})</span>
              {majorite === 'article_25' && totalTantiemes > 0 && (
                <span className="text-gray-400">/ {totalTantiemes} tot.</span>
              )}
            </div>
            {canEdit && (
              <div className="flex items-center gap-1.5">
                {isOptional && (
                  <Button size="sm" variant="secondary" onClick={handleSkip} loading={saving}>
                    <SkipForward size={12} /> Passer
                  </Button>
                )}
                <Button
                  size="sm"
                  onClick={handleSave}
                  loading={saving}
                  disabled={!dirty || !pret}
                  title={!pret ? 'Saisissez le vote de chaque participant' : undefined}
                >
                  <Save size={12} /> Enregistrer
                </Button>
              </div>
            )}
          </div>
          {adoptePrevu !== null && (
            <div className={`text-xs font-semibold flex items-center gap-1.5 ${adoptePrevu ? 'text-green-600' : 'text-red-600'}`}>
              {adoptePrevu ? 'Serait adoptée' : 'Serait refusée'}
              <span className="font-normal text-gray-400">({MAJORITE_LABELS[secondRequis ?? majoriteResolution]})</span>
            </div>
          )}

          {correspondantsEcartes.length > 0 && (
            <p className="text-xs text-amber-800">
              Résolution amendée : le vote « pour » par correspondance de {correspondantsEcartes.map(getName).join(', ')} n&apos;est pas compté (art. 17-1 A, assimilé à un défaillant).
            </p>
          )}
          {secondVote}
        </div>
      </div>
    </div>
  );
}