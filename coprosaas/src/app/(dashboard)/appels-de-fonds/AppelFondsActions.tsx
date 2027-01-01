// ============================================================
// Client Component : Formulaire de création d'un appel de fonds
// Flux en 2 étapes : (1) choix source AG / exceptionnel →
// (2) confirmation budget + échéancier.
// ============================================================
'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/lazy-client';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import Input from '@/components/ui/Input';
import { logClientEvent } from '@/lib/client-log-event';
import { revalidateCoproFinance } from '@/lib/actions/revalidate-copro-finance';
import { toast } from 'sonner';
import {
  collectAvailableRepartitionGroups,
  formatEuros,
  formatRepartitionScope,
  getParisDateInputValue,
  repartitionParPostes,
} from '@/lib/utils';
import { grouperResolutionsAg, postesTravaux, type BudgetResolution, type EntreeImport } from '@/lib/ag-import';
import { anneeCourante, exerciceResolution, exerciceTravaux } from '@/lib/exercice';
import { repartirVersements } from '@/lib/appel-repartition';
import { Plus, Trash2, AlertTriangle, CheckCircle, ChevronDown, ChevronUp, Calendar } from 'lucide-react';

interface Copropriete { id: string; nom: string; }
interface AppelFondsActionsProps {
  coproprietes: Copropriete[];
  showLabel?: boolean;
  label?: string;
  specialChargesEnabled?: boolean;
  autoOpen?: boolean;
  /** Résolutions du budget à pré-importer à l'ouverture. */
  budgetResolutionIds?: string[];
}

interface Poste {
  libelle: string;
  categorie: string;
  montant: string;
  repartition_type?: 'generale' | 'groupe';
  repartition_cible?: string | null;
}
const POSTE_VIDE: Poste = {
  libelle: '',
  categorie: 'autre',
  montant: '',
  repartition_type: 'generale',
  repartition_cible: null,
};

interface AGWithBudgets extends EntreeImport {
  ag_id: string;
  ag_titre: string;
  ag_date: string;
}

function addMonths(dateStr: string, months: number): string {
  const [year, month, day] = dateStr.split('-').map((p) => parseInt(p, 10));
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCMonth(d.getUTCMonth() + months);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

function roundToCents(value: number): number {
  return Math.round(value * 100) / 100;
}

const PERIODICITE_MOIS: Record<string, number> = {
  mensuel: 1, trimestriel: 3, semestriel: 6, annuel: 12,
};
const PERIODICITE_NB: Record<string, number> = {
  mensuel: 12, trimestriel: 4, semestriel: 2, annuel: 1,
};
const MAX_AUTO_SNAP_DIFF = 0.2; // Tolérance max (en €) pour corriger automatiquement l'arrondi.

function detectPeriodicite(dates: string[]): 'mensuel' | 'trimestriel' | 'semestriel' | 'annuel' {
  if (dates.length < 2) return 'trimestriel';
  const d1 = new Date(dates[0] + 'T00:00:00');
  const d2 = new Date(dates[1] + 'T00:00:00');
  const diff = (d2.getFullYear() - d1.getFullYear()) * 12 + (d2.getMonth() - d1.getMonth());
  if (diff <= 1) return 'mensuel';
  if (diff <= 3) return 'trimestriel';
  if (diff <= 6) return 'semestriel';
  return 'annuel';
}

export default function AppelFondsActions({ coproprietes, showLabel, label, specialChargesEnabled = true, autoOpen, budgetResolutionIds }: AppelFondsActionsProps) {
  const router = useRouter();
  const supabase = createClient();

  const [isOpen, setIsOpen] = useState(autoOpen ?? false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lotsLoading, setLotsLoading] = useState(false);
  const [lotsError, setLotsError] = useState('');

  const [lots, setLots] = useState<{
    id: string;
    numero: string;
    tantiemes: number;
    coproprietaire_id: string | null;
    batiment?: string | null;
    groupes_repartition?: string[] | null;
    tantiemes_groupes?: Record<string, number> | null;
    coproprietaire?: { id: string; nom: string; prenom: string };
  }[]>([]);

  const [agsDisponibles, setAgsDisponibles] = useState<AGWithBudgets[]>([]);
  const [loadingAGs, setLoadingAGs] = useState(false);
  const [appelsExistants, setAppelsExistants] = useState<{ ag_resolution_id: string | null; montant_total: number }[]>([]);
  const [confirmerDoublon, setConfirmerDoublon] = useState(false);
  const [doublonServeur, setDoublonServeur] = useState(false);
  const anneesCloturees = useRef(new Set<number>());

  // « new=1 » n'ouvre la fenêtre qu'une fois : sinon elle se rouvre après la création.
  useEffect(() => {
    if (!autoOpen) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has('new')) return;
    url.searchParams.delete('new');
    window.history.replaceState(null, '', url);
  }, [autoOpen]);

  const appelsDe = (entree: AGWithBudgets) => {
    const ids = new Set(entree.resolutions.map((r) => r.id));
    // Une révision complète un budget déjà appelé : compter aussi les appels du même exercice.
    const revision = entree.resolutions.find((r) => r.type_resolution === 'revision_budget');
    if (revision) {
      const annee = exerciceResolution(revision.titre, entree.ag_date, revision.type_resolution);
      for (const autre of agsDisponibles) {
        const memeExercice = autre.resolutions.some(
          (r) => (r.type_resolution === 'budget_previsionnel' || r.type_resolution === 'revision_budget')
            && exerciceResolution(r.titre, autre.ag_date, r.type_resolution) === annee,
        );
        if (memeExercice) autre.resolutions.forEach((r) => ids.add(r.id));
      }
    }
    return appelsExistants.filter((appel) => appel.ag_resolution_id && ids.has(appel.ag_resolution_id));
  };

  // Copropriété courante
  const coproprieteId = coproprietes[0]?.id ?? '';

  // Étape 1 : AG choisie (null = pas encore sélectionnée)
  const [agImportee, setAgImportee] = useState<AGWithBudgets | null>(null);
  const [isExceptionnel, setIsExceptionnel] = useState(false);
  const [typeAppelExceptionnel, setTypeAppelExceptionnel] = useState<'budget_previsionnel' | 'fonds_travaux' | 'exceptionnel'>('budget_previsionnel');
  const [resolutionLieeId, setResolutionLieeId] = useState('');
  // Champ libre "dont fonds travaux" pour les appels sans AG
  const [montantFTManuel, setMontantFTManuel] = useState('');

  // Étape 2 : données du formulaire
  const [titre, setTitre] = useState('');
  // Vide = année de l'échéance.
  const [exercice, setExercice] = useState('');
  const [postes, setPostes] = useState<Poste[]>([{ ...POSTE_VIDE }]);
  const [postesExpanded, setPostesExpanded] = useState(false);
  const [repartitionExpanded, setRepartitionExpanded] = useState(false);

  // Échéancier
  const [useEcheancier, setUseEcheancier] = useState(false);
  const [dateSingle, setDateSingle] = useState('');             // versement unique
  const [editableVersements, setEditableVersements] = useState<{ date: string; montant: string }[]>([]); // versements multiples (éditables)
  const [fromAGDates, setFromAGDates] = useState(false);
  const [importPastAsPaid, setImportPastAsPaid] = useState(false);
  // Générateur automatique
  const [genDateDebut, setGenDateDebut] = useState('');
  const [genPeriodicite, setGenPeriodicite] = useState<'mensuel' | 'trimestriel' | 'semestriel' | 'annuel'>('trimestriel');

  const availableRepartitionGroups = useMemo(() => collectAvailableRepartitionGroups(lots), [lots]);
  const hasSpecialRepartitionChoices = specialChargesEnabled && availableRepartitionGroups.length > 0;
  const shouldShowRepartitionSelector = hasSpecialRepartitionChoices || postes.some(
    (poste) => poste.repartition_type === 'groupe' && Boolean(poste.repartition_cible),
  );
  const isLoadingRepartitionChoices = specialChargesEnabled && lotsLoading && !hasSpecialRepartitionChoices;
  const hasRepartitionLoadingError = Boolean(lotsError) && !shouldShowRepartitionSelector;

  // -- Charger les lots ----------------------------------------
  useEffect(() => {
    if (!isOpen || !coproprieteId) return;

    let cancelled = false;

    const fetchLots = async () => {
      setLotsLoading(true);
      setLotsError('');

      const { data: lotRows, error: fetchError } = await supabase
        .from('lots')
        .select('id, numero, tantiemes, coproprietaire_id, batiment, groupes_repartition, tantiemes_groupes')
        .eq('copropriete_id', coproprieteId);

      if (cancelled) return;

      if (fetchError) {
        setLots([]);
        setLotsLoading(false);
        setLotsError('Impossible de charger les clés de répartition pour le moment.');
        return;
      }

      const coproIds = Array.from(new Set((lotRows ?? []).map((lot) => lot.coproprietaire_id).filter(Boolean))) as string[];
      let coproById = new Map<string, { id: string; nom: string; prenom: string }>();

      if (coproIds.length > 0) {
        const { data: coproRows } = await supabase
          .from('coproprietaires')
          .select('id, nom, prenom')
          .in('id', coproIds);

        if (cancelled) return;

        coproById = new Map((coproRows ?? []).map((copro) => [copro.id, copro]));
      }

      setLots((lotRows ?? []).map((lot) => ({
        ...lot,
        coproprietaire_id: lot.coproprietaire_id ?? null,
        coproprietaire: lot.coproprietaire_id ? coproById.get(lot.coproprietaire_id) : undefined,
      })));
      setLotsLoading(false);
    };

    void fetchLots();

    return () => {
      cancelled = true;
    };
  }, [coproprieteId, isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // -- Sélection d'une AG --------------------------------------
  function selectAG(ag: AGWithBudgets) {
    setAgImportee(ag);
    setIsExceptionnel(false);
    setConfirmerDoublon(false);
    setDoublonServeur(false);

    const agDateISO = ag.ag_date.slice(0, 10); // toujours YYYY-MM-DD
    const agYear = new Date(agDateISO + 'T00:00:00').getFullYear();
    const nextYear = agYear + 1; // les appels de fonds votés en AG concernent le budget n+1

    // Construire les postes depuis toutes les résolutions budgétaires
    const newPostes: Poste[] = [];
    let primaryResId = '';
    let hasBudgetPrev = false;
    let fondsTravauxTotal = 0;
    for (const res of ag.resolutions) {
      if (!primaryResId) primaryResId = res.id;
      if (res.type_resolution === 'budget_previsionnel' || res.type_resolution === 'revision_budget') {
        hasBudgetPrev = true;
        if (res.budget_postes?.length) {
          newPostes.push(...res.budget_postes.map((p) => ({
            libelle: p.libelle,
            categorie: p.categorie ?? 'autre',
            montant: String(p.montant),
            repartition_type: p.repartition_type ?? 'generale',
            repartition_cible: p.repartition_cible ?? null,
          })));
        }
      }
      if (res.type_resolution === 'fonds_travaux' || res.type_resolution === 'revision_fonds_travaux') {
        if (res.fonds_travaux_montant) {
          newPostes.push({ libelle: 'Fonds de travaux (ALUR)', categorie: 'fonds_travaux_alur', montant: String(res.fonds_travaux_montant) });
          fondsTravauxTotal += res.fonds_travaux_montant;
        }
      }
      if (res.type_resolution === 'travaux') {
        newPostes.push(...postesTravaux(res));
      }
    }
    setPostes(newPostes.length > 0 ? newPostes : [{ ...POSTE_VIDE }]);
    setResolutionLieeId(primaryResId);

    // Exercice du budget : l'année citée dans son titre, sinon l'année suivant l'AG.
    const budgetRes = ag.resolutions.find((r) => r.type_resolution === 'budget_previsionnel' || r.type_resolution === 'revision_budget')
      ?? ag.resolutions.find((r) => r.type_resolution === 'fonds_travaux' || r.type_resolution === 'revision_fonds_travaux');
    const budgetYear = budgetRes ? exerciceResolution(budgetRes.titre, agDateISO, budgetRes.type_resolution) : nextYear;
    const hasTravaux = ag.resolutions.some((r) => r.type_resolution === 'travaux');
    const travauxRes = budgetRes ? undefined : ag.resolutions.find((r) => r.type_resolution === 'travaux');
    // Des travaux appelés après la clôture de leur année passent sur l'exercice en cours.
    const anneeTravaux = travauxRes ? exerciceTravaux(travauxRes.titre, agDateISO) : null;
    setExercice(budgetRes
      ? String(budgetYear)
      : anneeTravaux ? String(anneesCloturees.current.has(anneeTravaux) ? anneeCourante() : anneeTravaux) : '');
    // Le calendrier voté vise le budget suivant : une révision porte sur l'exercice en cours.
    const estRevision = budgetRes?.type_resolution?.startsWith('revision_') ?? false;
    const datesVotees = estRevision ? ag.votedDates.filter((d) => d.startsWith(`${budgetYear}-`)) : ag.votedDates;
    if (hasBudgetPrev) {
      setTitre(`Calendrier de financement du budget prévisionnel et du fonds travaux ${budgetYear}`);
    } else if (hasTravaux && ag.resolutions.length === 1) {
      setTitre(`Appel de fonds travaux — ${ag.resolutions[0].titre}`);
    } else if (hasTravaux) {
      setTitre(`Appel de fonds travaux ${agYear}`);
    } else {
      setTitre(`Calendrier de financement du budget prévisionnel et du fonds travaux ${budgetYear}`);
    }

    // Montant local (dépenses + fonds travaux) pour initialiser les versements
    const localMontantTotal = (newPostes.length > 0 ? newPostes : [{ ...POSTE_VIDE }])
      .reduce((s, p) => p.categorie === 'fonds_travaux_alur' ? s : s + (parseFloat(p.montant) || 0), 0);
    const localTotalAvecFT = localMontantTotal + fondsTravauxTotal;

    // Échéancier voté en AG
    if (datesVotees.length >= 2) {
      const montants = localTotalAvecFT > 0
        ? repartirVersements(localTotalAvecFT, datesVotees.length)
        : datesVotees.map(() => 0);
      setEditableVersements(datesVotees.map((d, i) => ({ date: d, montant: String(montants[i]) })));
      setFromAGDates(true);
      setUseEcheancier(true);
      setDateSingle(datesVotees[0]);
      setGenDateDebut(datesVotees[0]);
      setGenPeriodicite(detectPeriodicite(datesVotees));
    } else if (datesVotees.length === 1 || estRevision) {
      // Révision : un seul versement, pour le complément à appeler.
      const aujourdhui = getParisDateInputValue(new Date().toISOString());
      const date = datesVotees[0] ?? (aujourdhui.startsWith(`${budgetYear}-`) ? aujourdhui : `${budgetYear}-01-01`);
      setEditableVersements([]);
      setFromAGDates(false);
      setUseEcheancier(false);
      setDateSingle(date);
      setGenDateDebut(date);
    } else {
      // Pas de calendrier_financement voté : génération automatique d'un échéancier trimestriel
      const yearStart = `${budgetYear}-01-01`;
      const hasAmount = localTotalAvecFT > 0;
      const hasSource = hasBudgetPrev || fondsTravauxTotal > 0 || hasTravaux;
      if (hasAmount && hasSource) {
        const nb = PERIODICITE_NB['trimestriel'];
        const montants = repartirVersements(localTotalAvecFT, nb);
        setEditableVersements(
          Array.from({ length: nb }, (_, i) => ({
            date: addMonths(yearStart, i * PERIODICITE_MOIS['trimestriel']),
            montant: String(montants[i]),
          }))
        );
        setFromAGDates(false);
        setUseEcheancier(true);
      } else {
        setEditableVersements([]);
        setFromAGDates(false);
        setUseEcheancier(hasSource);
      }
      setDateSingle(yearStart);
      setGenDateDebut(yearStart);
      setGenPeriodicite('trimestriel');
    }
    setPostesExpanded(false);
  }

  // -- Charger les AGs terminées avec budgets approuvés --------
  useEffect(() => {
    if (!isOpen || !coproprieteId) return;
    const fetchAGs = async () => {
      setLoadingAGs(true);
      const { data: ags } = await supabase
        .from('assemblees_generales')
        .select('id, titre, date_ag')
        .eq('copropriete_id', coproprieteId)
        .eq('statut', 'terminee')
        .order('date_ag', { ascending: false });

      if (!ags?.length) {
        setLoadingAGs(false);
        return;
      }

      const { data: resolutions } = await supabase
        .from('resolutions')
        .select('id, titre, type_resolution, budget_postes, fonds_travaux_montant, montant_travaux, ag_id')
        .in('ag_id', ags.map((a) => a.id))
        .in('type_resolution', ['budget_previsionnel', 'revision_budget', 'fonds_travaux', 'revision_fonds_travaux', 'calendrier_financement', 'travaux'])
        .eq('statut', 'approuvee');

      const grouped: AGWithBudgets[] = ags.flatMap((ag) =>
        grouperResolutionsAg(((resolutions ?? []) as (BudgetResolution & { ag_id: string })[]).filter((r) => r.ag_id === ag.id))
          .map((entree) => ({ ag_id: ag.id, ag_titre: ag.titre, ag_date: ag.date_ag, ...entree })),
      );

      setAgsDisponibles(grouped);

      const { data: clos } = await supabase
        .from('exercices')
        .select('annee')
        .eq('copropriete_id', coproprieteId)
        .eq('statut', 'cloture');
      anneesCloturees.current = new Set((clos ?? []).map((exercice) => exercice.annee));

      const ids = grouped.flatMap((entree) => entree.resolutions.map((r) => r.id));
      const { data: existants } = ids.length
        ? await supabase
            .from('appels_de_fonds')
            .select('ag_resolution_id, montant_total')
            .in('ag_resolution_id', ids)
            .neq('statut', 'annulee')
        : { data: [] };
      setAppelsExistants(existants ?? []);
      setLoadingAGs(false);

      const voulu = budgetResolutionIds
        ? grouped.find((entree) => entree.resolutions.some((r) => budgetResolutionIds.includes(r.id)))
        : undefined;
      if (voulu || grouped.length === 1) {
        selectAG(voulu ?? grouped[0]);
      }
    };

    fetchAGs();
  }, [isOpen, coproprieteId, supabase]); // eslint-disable-line react-hooks/exhaustive-deps -- présélection lue à l'ouverture seulement

  // -- Réinitialiser le choix d'AG -----------------------------
  const resetAG = () => {
    setAgImportee(null);
    setIsExceptionnel(false);
    setTypeAppelExceptionnel('budget_previsionnel');
    setResolutionLieeId('');
    setMontantFTManuel('');
    setPostes([{ ...POSTE_VIDE }]);
    setEditableVersements([]);
    setFromAGDates(false);
    setDateSingle('');
    setUseEcheancier(false);
    setGenDateDebut('');
    setGenPeriodicite('trimestriel');
    setTitre('');
    setExercice('');
    setPostesExpanded(false);
    setImportPastAsPaid(false);
    setConfirmerDoublon(false);
    setDoublonServeur(false);
  };

  const startExceptionnel = () => {
    resetAG();
    setIsExceptionnel(true);
    setTypeAppelExceptionnel('budget_previsionnel');
    setMontantFTManuel('');
    setTitre('');
    setPostesExpanded(true);
  };

  // -- Calculs -------------------------------------------------
  const montantTotal = postes.reduce((s, p) => p.categorie === 'fonds_travaux_alur' ? s : s + (parseFloat(p.montant) || 0), 0);
  // Avec une AG, le fonds travaux vient de ses lignes (modifiables) ; sans AG, du champ dédié.
  const montantFTEffectif = agImportee
    ? roundToCents(postes.reduce((s, p) => p.categorie === 'fonds_travaux_alur' ? s + (parseFloat(p.montant) || 0) : s, 0))
    : (parseFloat(montantFTManuel) || 0);
  const totalBudgetAvecFT = roundToCents(montantTotal + montantFTEffectif);
  const postesPourRepartition = useMemo(() => {
    const validPostes = postes
      .filter((poste) => poste.libelle.trim() && (parseFloat(poste.montant) || 0) > 0)
      .map((poste) => ({
        libelle: poste.libelle.trim(),
        categorie: poste.categorie,
        montant: parseFloat(poste.montant) || 0,
        repartition_type: poste.repartition_type ?? 'generale',
        repartition_cible: poste.repartition_type === 'groupe' ? (poste.repartition_cible ?? null) : null,
      }));

    if (
      !agImportee
      && typeAppelExceptionnel === 'budget_previsionnel'
      && montantFTEffectif > 0
      && !validPostes.some((poste) => poste.categorie === 'fonds_travaux_alur')
    ) {
      validPostes.push({
        libelle: 'Fonds de travaux (ALUR)',
        categorie: 'fonds_travaux_alur',
        montant: montantFTEffectif,
        repartition_type: 'generale',
        repartition_cible: null,
      });
    }

    return validPostes;
  }, [agImportee, montantFTEffectif, postes, typeAppelExceptionnel]);
  // -- Générer l'échéancier depuis les contrôles ---------------
  const genererEcheancier = () => {
    if (!genDateDebut) return;
    const nb = PERIODICITE_NB[genPeriodicite] ?? 4;
    const montants = totalBudgetAvecFT > 0 ? repartirVersements(totalBudgetAvecFT, nb) : Array<number>(nb).fill(0);
    setEditableVersements(Array.from({ length: nb }, (_, i) => ({
      date: addMonths(genDateDebut, i * PERIODICITE_MOIS[genPeriodicite]),
      montant: String(montants[i]),
    })));
    setFromAGDates(false);
  };

  const totalEcheancier = useEcheancier
    ? roundToCents(editableVersements.reduce((s, v) => s + (parseFloat(v.montant) || 0), 0))
    : totalBudgetAvecFT;
  const ecartEcheancier = roundToCents(totalEcheancier - totalBudgetAvecFT);
  const hasEcheancierMismatch = useEcheancier
    && editableVersements.length > 0
    && Math.abs(ecartEcheancier) >= 0.01;
  const canAutoSnapEcheancier = hasEcheancierMismatch && Math.abs(ecartEcheancier) <= MAX_AUTO_SNAP_DIFF;
  const hasHardEcheancierMismatch = hasEcheancierMismatch && !canAutoSnapEcheancier;

  const snapLastVersementIfPossible = () => {
    if (!useEcheancier || editableVersements.length === 0) return;
    const currentTotal = roundToCents(editableVersements.reduce((s, v) => s + (parseFloat(v.montant) || 0), 0));
    const ecartToApply = roundToCents(totalBudgetAvecFT - currentTotal);
    if (Math.abs(ecartToApply) < 0.01 || Math.abs(ecartToApply) > MAX_AUTO_SNAP_DIFF) return;

    const lastIndex = editableVersements.length - 1;
    const lastAmount = parseFloat(editableVersements[lastIndex]?.montant) || 0;
    const snappedLastAmount = roundToCents(lastAmount + ecartToApply);
    if (snappedLastAmount <= 0) return;

    setEditableVersements((prev) => prev.map((v, i) => (
      i === prev.length - 1 ? { ...v, montant: String(snappedLastAmount) } : v
    )));
  };

  const updateVersementMontant = (index: number, montant: string) => {
    setEditableVersements((prev) => {
      const next = prev.map((x, j) => (j === index ? { ...x, montant } : x));
      if (!useEcheancier || next.length < 2) return next;

      const lastIndex = next.length - 1;
      if (index === lastIndex) return next;

      // Le dernier versement absorbe automatiquement l'écart restant.
      const sumWithoutLast = roundToCents(next.reduce((s, v, i) => i === lastIndex ? s : s + (parseFloat(v.montant) || 0), 0));
      const remainingForLast = roundToCents(totalBudgetAvecFT - sumWithoutLast);
      const adjustedLast = Math.max(0, remainingForLast);

      next[lastIndex] = { ...next[lastIndex], montant: String(adjustedLast) };
      return next;
    });
  };

  const repartition = useMemo(() => {
    const coproById = new Map<string, { id: string; nom: string; prenom: string }>();
    for (const lot of lots) {
      if (lot.coproprietaire) {
        coproById.set(lot.coproprietaire.id, lot.coproprietaire);
      }
    }

    return repartitionParPostes(totalBudgetAvecFT, lots, postesPourRepartition).map((row) => ({
      ...row,
      cop: coproById.get(row.copId) ?? { id: row.copId, nom: 'Copropriétaire', prenom: '' },
    }));
  }, [lots, postesPourRepartition, totalBudgetAvecFT]);

  const typeAppel = isExceptionnel ? typeAppelExceptionnel
    : agImportee?.resolutions.find((r) => r.id === resolutionLieeId)?.type_resolution ?? 'exceptionnel';

  const finalDatesCount = useEcheancier ? editableVersements.length : 1;
  const today = getParisDateInputValue(new Date().toISOString());
  const dates = (useEcheancier ? editableVersements.map((v) => v.date) : [dateSingle]).filter(Boolean);
  const pastCount = dates.filter((date) => date < today).length;
  const anneeEcheance = Number(dates[0]?.slice(0, 4)) || anneeCourante();
  const exerciceOptions = [...new Set([anneeEcheance - 1, anneeEcheance, anneeEcheance + 1, ...(exercice ? [Number(exercice)] : [])])].sort();
  const lotsSansProprietaire = lots.filter((lot) => !lot.coproprietaire_id).length;
  const dejaAppeles = agImportee ? appelsDe(agImportee) : [];
  const montantDejaAppele = roundToCents(dejaAppeles.reduce((s, appel) => s + appel.montant_total, 0));
  const doublonPossible = dejaAppeles.length > 0 || doublonServeur;
  const hasLockedSpecialScopes = !specialChargesEnabled && postesPourRepartition.some((poste) => poste.repartition_type === 'groupe');

  // -- Soumission ----------------------------------------------
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    const postesValides = postesPourRepartition;
    if (specialChargesEnabled && lotsLoading) {
      setError('Chargement des clés de répartition en cours. Réessayez dans un instant.');
      setLoading(false);
      return;
    }
    if (lotsError) {
      setError(lotsError);
      setLoading(false);
      return;
    }
    if (postesValides.length === 0) {
      setError('Ajoutez au moins un poste avec un montant.');
      setLoading(false);
      return;
    }
    if (!specialChargesEnabled && postesValides.some((poste) => poste.repartition_type === 'groupe')) {
      setError('Activez l’option Charges spéciales pour créer un appel ciblé par bâtiment ou groupe.');
      setLoading(false);
      return;
    }

    let finalVersements = useEcheancier
      ? editableVersements
      : (dateSingle ? [{ date: dateSingle, montant: String(totalBudgetAvecFT) }] : []);

    if (finalVersements.length === 0 || finalVersements.some((v) => !v.date)) {
      setError("Renseignez toutes les dates de versement.");
      setLoading(false);
      return;
    }
    if (useEcheancier && finalVersements.some((v) => !(parseFloat(v.montant) > 0))) {
      setError("Renseignez un montant positif pour chaque versement.");
      setLoading(false);
      return;
    }
    if (useEcheancier && canAutoSnapEcheancier) {
      const ecartToApply = roundToCents(totalBudgetAvecFT - totalEcheancier);
      const lastIndex = finalVersements.length - 1;
      const lastAmount = parseFloat(finalVersements[lastIndex]?.montant) || 0;
      const snappedLastAmount = roundToCents(lastAmount + ecartToApply);
      if (snappedLastAmount <= 0) {
        setError("Impossible d'appliquer la correction automatique : le dernier versement deviendrait nul ou négatif.");
        setLoading(false);
        return;
      }
      finalVersements = finalVersements.map((v, i) => i === lastIndex ? { ...v, montant: String(snappedLastAmount) } : v);
      setEditableVersements(finalVersements);
    }
    if (useEcheancier && hasHardEcheancierMismatch) {
      setError(`Le total de l'échéancier (${formatEuros(totalEcheancier)}) doit être égal au budget total (${formatEuros(totalBudgetAvecFT)}).`);
      setLoading(false);
      return;
    }

    if (postes.some((poste) => (parseFloat(poste.montant) || 0) > 0 && !poste.libelle.trim())) {
      setError('Renseignez un libellé pour chaque poste avec un montant.');
      setLoading(false);
      return;
    }

    if (doublonPossible && !confirmerDoublon) {
      setError('Des appels existent déjà pour ce vote : cochez la confirmation pour en créer d’autres.');
      setLoading(false);
      return;
    }

    // Création côté serveur, en une seule transaction : tout est créé ou rien.
    try {
      const res = await fetch('/api/appels-de-fonds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          coproprieteId,
          titre: titre.trim(),
          typeAppel,
          agResolutionId: resolutionLieeId || null,
          postes: postesValides,
          versements: finalVersements.map((v) => ({ date: v.date, montant: parseFloat(v.montant) || 0 })),
          importPastAsPaid,
          confirmerDoublon,
          ...(exercice ? { exercice: Number(exercice) } : {}),
        }),
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({})) as { message?: string; code?: string };
        if (payload.code === 'APPELS_EXISTANTS') setDoublonServeur(true);
        setError(payload.message ?? 'La création a échoué.');
        setLoading(false);
        return;
      }
    } catch {
      setError('Erreur réseau : vérifiez la liste des appels avant de réessayer.');
      setLoading(false);
      return;
    }

    setLoading(false);
    close();
    // Log événement (keepalive fetch — survit aux navigations immédiates)
    const nb = finalVersements.length;
    logClientEvent({
      eventType: 'appel_fonds_created',
      label: `${nb} appel${nb > 1 ? 's' : ''} de fonds créé${nb > 1 ? 's' : ''} — ${titre.trim()}`,
      coproprieteId: coproprieteId,
    });
    toast.success(`${nb} appel${nb > 1 ? 's' : ''} de fonds créé${nb > 1 ? 's' : ''}.`);
    await revalidateCoproFinance(coproprieteId);
    router.refresh();
  };

  const close = () => {
    setIsOpen(false);
    resetAG();
    setIsExceptionnel(false);
    setTypeAppelExceptionnel('budget_previsionnel');
    setError('');
    setRepartitionExpanded(false);
    setPostesExpanded(false);
  };

  const etape1 = !agImportee && !isExceptionnel;

  return (
    <>
      <Button onClick={() => setIsOpen(true)} size={showLabel ? 'md' : 'sm'}>
        <Plus size={16} /> {showLabel ? (label ?? 'Créer un appel de fonds') : 'Créer'}
      </Button>

      <Modal isOpen={isOpen} onClose={close} title="Nouvel appel de fonds" size="xl">
        <form onSubmit={handleSubmit} className="space-y-5">

          {/* ── ÉTAPE 1 : Sélection de l'AG ─────────────────── */}
          {etape1 && (
            <div>
              <p className="text-sm font-semibold text-gray-700 mb-3">Depuis quelle AG ?</p>
              {loadingAGs ? (
                <p className="text-xs text-gray-400 py-4 text-center">Chargement des assemblées…</p>
              ) : agsDisponibles.length === 0 ? (
                <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-800">
                  Aucune AG terminée avec un budget approuvé. Vous pouvez créer un appel exceptionnel ci-dessous.
                </div>
              ) : (
                <div className="space-y-2">
                  {agsDisponibles.map((ag, i) => {
                    const total = ag.resolutions.reduce((s, r) =>
                      s + (r.montant_travaux ?? r.fonds_travaux_montant ?? (r.budget_postes ?? []).reduce((x, p) => x + p.montant, 0)), 0);
                    const agDate = new Date(ag.ag_date.slice(0, 10) + 'T00:00:00');
                    const isFirst = i === 0;
                    return (
                      <button key={`${ag.ag_id}-${ag.resolutions[0]?.id}`} type="button" onClick={() => selectAG(ag)}
                        className="w-full flex items-center justify-between gap-3 bg-white hover:bg-blue-50 border border-gray-200 hover:border-blue-300 rounded-xl px-4 py-3 text-left transition-colors">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            {isFirst && <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full font-semibold">Dernière AG</span>}
                            <span className="text-sm font-semibold text-gray-800">{ag.ag_titre}</span>
                          </div>
                          <p className="text-xs text-gray-500 mt-0.5">
                            {agDate.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
                            {ag.votedDates.length > 0 && (
                              <span className="ml-2 text-indigo-600 font-medium">
                                · {ag.votedDates.length} versement{ag.votedDates.length > 1 ? 's' : ''} votés
                              </span>
                            )}
                          </p>
                          {ag.budgetLabel && (
                            <span className="inline-block mt-1 text-xs bg-violet-100 text-violet-700 px-2 py-0.5 rounded-full font-semibold">
                              {ag.budgetLabel}
                            </span>
                          )}
                          {appelsDe(ag).length > 0 && (
                            <span className="inline-block mt-1 ml-1 text-xs bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full font-semibold">
                              Déjà appelé
                            </span>
                          )}
                        </div>
                        <span className="text-base font-bold text-blue-700 shrink-0">{formatEuros(total)}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              <button type="button" onClick={startExceptionnel}
                className="mt-4 text-xs text-gray-500 hover:text-gray-700 underline underline-offset-2 flex items-center gap-1">
                <AlertTriangle size={12} className="text-amber-700" />
                Créer un appel exceptionnel sans AG
              </button>
            </div>
          )}

          {/* ── ÉTAPE 2 : Configuration ─────────────────────── */}
          {(agImportee || isExceptionnel) && (
            <>
              {/* En-tête AG ou exceptionnel */}
              {agImportee ? (
                <div className="flex items-center justify-between bg-blue-50 rounded-xl px-4 py-3 border border-blue-200">
                  <div className="flex items-center gap-2">
                    <CheckCircle size={16} className="text-blue-600 shrink-0" />
                    <div>
                      <p className="text-sm font-semibold text-blue-800">{agImportee.ag_titre}</p>
                      <p className="text-xs text-blue-500">
                        {new Date(agImportee.ag_date.slice(0, 10) + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
                      </p>
                    </div>
                  </div>
                  <button type="button" onClick={resetAG}
                    className="text-xs text-blue-600 hover:text-blue-800 underline underline-offset-2 shrink-0">
                    Changer
                  </button>
                </div>
              ) : (
                <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 space-y-3">
                  {/* En-tête */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <AlertTriangle size={14} className="text-amber-600 shrink-0" />
                      <span className="text-xs font-medium text-amber-800">Appel sans AG</span>
                    </div>
                    <button type="button" onClick={resetAG}
                      className="text-xs text-amber-600 hover:text-amber-900 underline underline-offset-2">
                      Annuler
                    </button>
                  </div>

                  {/* Type + champ FT sur la même ligne */}
                  <div className="flex flex-wrap items-end gap-3">
                    {/* Sélecteur de type */}
                    <div className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-amber-700">Type</span>
                      <div className="flex gap-1.5">
                        {([
                          { value: 'budget_previsionnel', label: 'Provisions' },
                          { value: 'exceptionnel',        label: 'Exceptionnel' },
                        ] as const).map((opt) => (
                          <button key={opt.value} type="button"
                            onClick={() => { setTypeAppelExceptionnel(opt.value); setMontantFTManuel(''); }}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                              typeAppelExceptionnel === opt.value
                                ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
                                : 'bg-white text-amber-700 border-amber-300 hover:border-amber-500'
                            }`}>
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Champ FT inline — uniquement pour provisions */}
                    {typeAppelExceptionnel === 'budget_previsionnel' && (
                      <div className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-amber-700">
                          Dont fonds travaux ALUR
                          <span className="font-normal text-amber-500 ml-1">(optionnel)</span>
                        </span>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number" min="0" step="0.01" placeholder="0,00"
                            value={montantFTManuel}
                            onChange={(e) => setMontantFTManuel(e.target.value)}
                            className="w-28 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                          />
                          <span className="text-xs text-amber-600">€</span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Titre */}
              <Input
                label="Titre de l'appel de fonds"
                value={titre}
                onChange={(e) => setTitre(e.target.value)}
                placeholder={`Appel de fonds ${anneeCourante()}`}
                required
              />

              <label className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
                <span className="font-semibold uppercase tracking-wide text-gray-500">Exercice</span>
                <select
                  value={exercice}
                  onChange={(e) => setExercice(e.target.value)}
                  className="min-h-8 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">Année de l&apos;échéance</option>
                  {exerciceOptions.map((year) => (
                    <option key={year} value={year}>{year}</option>
                  ))}
                </select>
                <span className="text-gray-400">Utilisé pour la régularisation.</span>
              </label>

              {/* ── Budget ──────────────────────────────────── */}
              <div className="border border-gray-200 rounded-xl overflow-hidden">
                <button type="button" onClick={() => setPostesExpanded((v) => !v)}
                  className="w-full flex items-center justify-between px-4 py-3 bg-gray-50 hover:bg-gray-100 transition-colors">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-gray-700">Budget</span>
                    {agImportee && <span className="text-xs text-gray-400 font-normal">importé depuis l&apos;AG</span>}
                  </div>
                  <div className="flex items-center gap-3">
                    {montantFTEffectif > 0 && (
                      <span className="text-xs text-gray-500">dont {formatEuros(montantFTEffectif)} de fonds travaux</span>
                    )}
                    <span className="text-base font-bold text-blue-700">{formatEuros(totalBudgetAvecFT)}</span>
                    {postesExpanded
                      ? <ChevronUp size={16} className="text-gray-400" />
                      : <ChevronDown size={16} className="text-gray-400" />}
                  </div>
                </button>

                {postesExpanded && (
                  <div className="p-3 space-y-2 border-t border-gray-200 bg-white">
                    <div className={`rounded-lg px-3 py-2 text-xs ${specialChargesEnabled ? 'border border-blue-100 bg-blue-50 text-blue-700' : 'border border-amber-200 bg-amber-50 text-amber-800'}`}>
                      <p className="font-medium">Par défaut, chaque ligne est répartie en charges communes.</p>
                      <p className={`mt-0.5 ${hasRepartitionLoadingError ? 'text-red-600' : specialChargesEnabled ? 'text-blue-600' : 'text-amber-700'}`}>
                        {specialChargesEnabled
                          ? (
                            isLoadingRepartitionChoices
                              ? 'Chargement des clés de répartition…'
                              : hasRepartitionLoadingError
                                ? lotsError
                                : availableRepartitionGroups.length === 0
                                  ? 'Ajoutez d’abord une clé spéciale dans le paramétrage de la copropriété.'
                                  : `Vous pouvez aussi cibler : ${availableRepartitionGroups.join(', ')}.`
                          )
                          : 'Les répartitions spéciales sont réservées à l’option payante Charges spéciales. Vous pouvez néanmoins conserver des charges communes.'}
                      </p>
                    </div>
                    <div className="hidden sm:grid grid-cols-[1fr_6rem_9rem_2rem] gap-2 text-xs text-gray-400 px-1">
                      <span>Libellé</span>
                      <span className="text-right">Montant (€)</span>
                      <span>Répartition</span>
                      <span />
                    </div>
                    {postes.map((poste, idx) => (
                      <div key={idx} className="grid grid-cols-[minmax(0,1fr)_6rem] sm:grid-cols-[minmax(0,1fr)_6rem_9rem_2rem] items-center gap-2">
                        <input type="text" placeholder="Ex : Entretien ascenseur" value={poste.libelle}
                          onChange={(e) => setPostes((p) => p.map((x, i) => i === idx ? { ...x, libelle: e.target.value } : x))}
                          className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                        <input type="number" min="0" step="0.01" placeholder="0,00" value={poste.montant}
                          onChange={(e) => setPostes((p) => p.map((x, i) => i === idx ? { ...x, montant: e.target.value } : x))}
                          className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-right focus:outline-none focus:ring-2 focus:ring-blue-500" />
                        {shouldShowRepartitionSelector ? (
                          <select
                            value={poste.repartition_type === 'groupe' && poste.repartition_cible ? `groupe:${poste.repartition_cible}` : 'generale'}
                            onChange={(e) => setPostes((p) => p.map((x, i) => i === idx ? {
                              ...x,
                              repartition_type: e.target.value.startsWith('groupe:') ? 'groupe' : 'generale',
                              repartition_cible: e.target.value.startsWith('groupe:') ? e.target.value.slice(7) : null,
                            } : x))}
                            className="rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                          >
                            <option value="generale">Charges communes</option>
                            {poste.repartition_type === 'groupe' && poste.repartition_cible && (!specialChargesEnabled || !availableRepartitionGroups.includes(poste.repartition_cible)) && (
                              <option value={`groupe:${poste.repartition_cible}`}>
                                {specialChargesEnabled ? poste.repartition_cible : `Lecture seule · ${poste.repartition_cible}`}
                              </option>
                            )}
                            {specialChargesEnabled && availableRepartitionGroups.map((group) => (
                              <option key={group} value={`groupe:${group}`}>
                                {group}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-2 text-sm text-gray-600">
                            Charges communes
                          </div>
                        )}
                        {postes.length > 1 && (
                          <button type="button" onClick={() => setPostes((p) => p.filter((_, i) => i !== idx))}
                            aria-label="Supprimer le poste"
                            className="inline-flex h-8 w-8 items-center justify-center text-gray-400 hover:text-red-500 transition-colors">
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    ))}
                    <button type="button" onClick={() => setPostes((p) => [...p, { ...POSTE_VIDE }])}
                      className="text-xs text-blue-600 hover:text-blue-800 font-medium flex items-center gap-1 pt-1">
                      <Plus size={13} /> Ajouter un poste
                    </button>
                    {hasLockedSpecialScopes && (
                      <p className="text-xs text-amber-700">
                        Cet appel contient encore une clé spéciale. Activez l’option correspondante ou repassez les lignes concernées en charges communes pour continuer.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* ── Échéancier ──────────────────────────────── */}
              <div className="border border-gray-200 rounded-xl overflow-hidden">
                <div className="flex items-center justify-between px-4 py-3 bg-gray-50">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Calendar size={15} className="text-indigo-600" />
                    <span className="text-sm font-semibold text-gray-700">Échéancier</span>
                    {fromAGDates && editableVersements.length > 0 && (
                      <span className="text-xs text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full font-medium">
                        importé de l&apos;AG · modifiable
                      </span>
                    )}
                  </div>
                  <label className="flex items-center gap-1.5 cursor-pointer select-none shrink-0">
                    <input type="checkbox" checked={useEcheancier}
                      onChange={(e) => {
                        setUseEcheancier(e.target.checked);
                        if (!e.target.checked) setEditableVersements([]);
                      }}
                      className="rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
                    <span className="text-xs text-gray-600">Plusieurs versements</span>
                  </label>
                </div>

                <div className="p-4 space-y-3 bg-white">
                  {!useEcheancier ? (
                    /* ── Versement unique ── */
                    <Input
                      label="Date d'échéance"
                      type="date"
                      value={dateSingle}
                      onChange={(e) => setDateSingle(e.target.value)}
                      required
                    />
                  ) : (
                    /* ── Plusieurs versements ── */
                    <>
                      {editableVersements.length > 0 ? (
                        /* Liste éditable des versements */
                        <div className="space-y-2">
                          <div className="hidden sm:grid grid-cols-[6rem_1fr_7rem_1.5rem] gap-2 text-xs text-gray-400 px-1">
                            <span /><span>Date</span><span className="text-right">Montant (€)</span><span />
                          </div>
                          {editableVersements.map((v, i) => (
                            <div key={i} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                              <span className="text-xs text-gray-500 shrink-0 w-full sm:w-24">Versement {i + 1}</span>
                              <input
                                type="date"
                                value={v.date}
                                onChange={(e) => setEditableVersements((prev) => prev.map((x, j) => j === i ? { ...x, date: e.target.value } : x))}
                                className="flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                              />
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={v.montant}
                                onChange={(e) => updateVersementMontant(i, e.target.value)}
                                onBlur={() => {
                                  if (i === editableVersements.length - 1) snapLastVersementIfPossible();
                                }}
                                className="w-28 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-right focus:outline-none focus:ring-2 focus:ring-indigo-500"
                                placeholder="0,00"
                              />
                              {editableVersements.length > 1 && (
                                <button type="button"
                                  onClick={() => setEditableVersements((prev) => prev.filter((_, j) => j !== i))}
                                  aria-label={`Supprimer le versement ${i + 1}`}
                                  className="inline-flex h-8 w-8 items-center justify-center text-gray-400 hover:text-red-500 transition-colors">
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </div>
                          ))}
                          <div className="flex items-center justify-between pt-1">
                            <button type="button"
                              onClick={() => {
                                const last = editableVersements[editableVersements.length - 1];
                                const lastDate = last?.date || genDateDebut || '';
                                setEditableVersements((prev) => [...prev, {
                                  date: lastDate ? addMonths(lastDate, PERIODICITE_MOIS[genPeriodicite]) : '',
                                  montant: last?.montant ?? '',
                                }]);
                              }}
                              className="text-xs text-indigo-600 hover:text-indigo-800 font-medium flex items-center gap-1">
                              <Plus size={13} /> Ajouter un versement
                            </button>
                            {editableVersements.length > 1 && (
                              <span className={`text-xs tabular-nums ${hasHardEcheancierMismatch ? 'text-red-600' : canAutoSnapEcheancier ? 'text-amber-700' : 'text-gray-500'}`}>
                                Total : <span className={`font-semibold ${hasHardEcheancierMismatch ? 'text-red-700' : canAutoSnapEcheancier ? 'text-amber-800' : 'text-gray-700'}`}>{formatEuros(totalEcheancier)}</span>
                              </span>
                            )}
                          </div>
                        </div>
                      ) : (
                        /* Générateur automatique */
                        <div className="bg-gray-50 rounded-xl p-3 space-y-3">
                          <p className="text-xs text-gray-500">Définissez l&apos;échéancier automatiquement, puis modifiez les dates si besoin.</p>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-xs font-medium text-gray-600 mb-1">1er versement</label>
                              <input type="date" value={genDateDebut}
                                onChange={(e) => setGenDateDebut(e.target.value)}
                                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-gray-600 mb-1">Périodicité</label>
                              <select value={genPeriodicite}
                                onChange={(e) => setGenPeriodicite(e.target.value as typeof genPeriodicite)}
                                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500">
                                <option value="mensuel">Mensuel (12×)</option>
                                <option value="trimestriel">Trimestriel (4×)</option>
                                <option value="semestriel">Semestriel (2×)</option>
                                <option value="annuel">Annuel (1×)</option>
                              </select>
                            </div>
                          </div>
                          <button type="button" onClick={genererEcheancier} disabled={!genDateDebut}
                            className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-200 disabled:text-gray-400 text-white text-xs font-semibold py-2 transition-colors">
                            Générer l&apos;échéancier
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {useEcheancier && editableVersements.length > 0 && (
                <div className={`rounded-xl border px-4 py-3 text-xs ${hasHardEcheancierMismatch ? 'bg-red-50 border-red-200 text-red-800' : canAutoSnapEcheancier ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`}>
                  <p className="font-semibold">
                    {hasHardEcheancierMismatch
                      ? "Le total de l'échéancier doit être égal au budget."
                      : canAutoSnapEcheancier
                        ? "Un écart de centimes sera corrigé automatiquement sur le dernier versement (à la sortie du champ montant, sinon à l'enregistrement)."
                        : 'Le total de l\'échéancier correspond au budget.'}
                  </p>
                  <p className="mt-1 tabular-nums">
                    Budget total : <span className="font-semibold">{formatEuros(totalBudgetAvecFT)}</span>
                    {' '}· Échéancier : <span className="font-semibold">{formatEuros(totalEcheancier)}</span>
                    {' '}· Écart : <span className="font-semibold">{formatEuros(ecartEcheancier)}</span>
                  </p>
                </div>
              )}

              {/* ── Aperçu répartition ──────────────────────── */}
              {totalBudgetAvecFT > 0 && repartition.length > 0 && (
                <div className="border border-gray-200 rounded-xl overflow-hidden">
                  <button type="button" onClick={() => setRepartitionExpanded((v) => !v)}
                    className="w-full flex items-center justify-between px-4 py-3 bg-gray-50 hover:bg-gray-100 transition-colors">
                    <span className="text-sm font-semibold text-gray-700">Répartition</span>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-gray-500">
                        {repartition.length} copropriétaire{repartition.length > 1 ? 's' : ''}
                        {finalDatesCount > 1 && ` · ${finalDatesCount} versements`}
                      </span>
                      {repartitionExpanded
                        ? <ChevronUp size={16} className="text-gray-400" />
                        : <ChevronDown size={16} className="text-gray-400" />}
                    </div>
                  </button>
                  {repartitionExpanded && (
                    <div className="border-t border-gray-200">
                      {postesPourRepartition.some((poste) => poste.repartition_type === 'groupe') && (
                        <div className="bg-blue-50 px-4 py-2 text-[11px] text-blue-700">
                          Clés spéciales : {postesPourRepartition
                            .filter((poste) => poste.repartition_type === 'groupe')
                            .map((poste) => `${poste.libelle} → ${formatRepartitionScope(poste.repartition_type, poste.repartition_cible)}`)
                            .join(' · ')}
                        </div>
                      )}
                      <table className="w-full text-xs">
                        <tbody>
                        {repartition.map((r) => (
                          <tr key={r.copId} className="border-t border-gray-100 hover:bg-gray-50">
                            <td className="px-4 py-2 font-medium text-gray-700">
                              {r.cop.prenom} {r.cop.nom}
                            </td>
                            <td className="px-4 py-2 text-right font-bold text-gray-800 tabular-nums">
                              {formatEuros(r.montant)}
                            </td>
                          </tr>
                        ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {doublonPossible && (
                <label className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  <input type="checkbox" className="mt-1" checked={confirmerDoublon} onChange={(e) => setConfirmerDoublon(e.target.checked)} />
                  <span>
                    <strong className="block">
                      {dejaAppeles.length > 0
                        ? `Déjà appelé pour ce vote : ${formatEuros(montantDejaAppele)} (${dejaAppeles.length} appel${dejaAppeles.length > 1 ? 's' : ''}).`
                        : 'Des appels existent déjà pour ce vote.'}
                    </strong>
                    Ce formulaire s’y ajoutera : les copropriétaires pourraient être facturés deux fois.
                    {agImportee?.resolutions.some((r) => r.type_resolution === 'revision_budget') && ' Pour une révision, ne créez que le complément.'}
                    {' '}Cochez pour confirmer.
                  </span>
                </label>
              )}

              {error && <p className="text-sm text-red-600">{error}</p>}

              {lotsSansProprietaire > 0 && (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
                  {lotsSansProprietaire} lot{lotsSansProprietaire > 1 ? 's' : ''} sans copropriétaire : leur quote-part sera répartie sur les autres.
                </p>
              )}
              {/* ── Récap avant enregistrement ──────────────── */}
              {totalBudgetAvecFT > 0 && repartition.length > 0 && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm">
                  <span className="text-gray-700">
                    Total appelé : <strong className="text-gray-900">{formatEuros(totalBudgetAvecFT)}</strong>
                  </span>
                  <span className="shrink-0 text-xs text-gray-500">
                    {repartition.length} copropriétaire{repartition.length > 1 ? 's' : ''}
                  </span>
                </div>
              )}

              {/* Versements échus : enregistrement comme réglés sur demande explicite */}
              {pastCount > 0 && (
                <label className="flex items-start gap-2 bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 text-xs text-blue-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={importPastAsPaid}
                    onChange={(e) => setImportPastAsPaid(e.target.checked)}
                    className="mt-0.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>
                    <span className="font-semibold">
                      Enregistrer {pastCount > 1 ? `les ${pastCount} versements passés comme déjà réglés` : 'le versement passé comme déjà réglé'} par tous (sans e-mail).
                    </span>{' '}
                    Vous pourrez ensuite décocher les copropriétaires qui n&apos;ont pas payé.
                    Si la case reste décochée, {pastCount > 1 ? 'ils sont créés' : 'il est créé'} en préparation, à émettre vous-même.
                  </span>
                </label>
              )}

              <div className="flex gap-3 pt-1">
                <Button type="submit" loading={loading} disabled={hasHardEcheancierMismatch}>
                  {finalDatesCount > 1 ? `Enregistrer ${finalDatesCount} appels` : 'Enregistrer'}
                </Button>
                <Button type="button" variant="secondary" onClick={close}>Annuler</Button>
              </div>
            </>
          )}

        </form>
      </Modal>
    </>
  );
}
