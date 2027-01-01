// ============================================================
// Client Component : Suivi des paiements d'un appel de fonds
// - Total dû + date d'exigibilité bien visible
// - Détail des postes par copropriétaire (expandable)
// - Marquer payé avec date optionnelle → MAJ solde copropriétaire
// - Envoi e-mail avec tracking (emailed_at) + sauvegarde auto document
// ============================================================
'use client';

import { useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/lazy-client';
import { revalidateCoproFinance } from '@/lib/actions/revalidate-copro-finance';
import { formatEuros, getParisDateInputValue, LABELS_CATEGORIE, repartitionParPostesDetailed } from '@/lib/utils';
import { buildAppelPostes, buildPersonalDetailRows, estEnRetard } from '@/lib/appel-repartition';
import { buildAvisAppelFondsPdfFileName } from '@/lib/pdf-filenames';
import {
  CheckCircle, Clock, XCircle, Loader2,
  ChevronUp, X, ReceiptText, FileDown, Eye, CheckCircle2, XCircle as XCircleErr,
} from 'lucide-react';
import { logCurrentUserEvent } from '@/lib/actions/log-user-event';

interface PosteDetail {
  libelle: string;
  categorie?: string | null;
  montant: number;
}

export interface Ligne {
  id: string;
  montant_du: number;
  regularisation_ajustement?: number;
  paye: boolean;
  date_paiement: string | null;
  coproprietaires: { id: string; nom: string; prenom: string; email?: string | null } | null;
}

interface AppelPartiel {
  id: string;
  titre: string;
  montant_total: number;
  date_echeance: string;
  description?: string | null;
  copropriete_id?: string;
  coproprietes?: { nom: string } | null;
  type_appel?: string | null;
  ag_resolution_id?: string | null;
  emailed_at?: string | null;
  montant_fonds_travaux?: number | null;
}

interface AppelFondsPaiementProps {
  appel: AppelPartiel;
  lignes: Ligne[];
  isSyndic: boolean;
  canWrite?: boolean;
  onLignesChange?: (lignes: Ligne[]) => void;
  emailStatusByEmail?: Record<string, 'ouvert' | 'envoyé' | 'erreur'> | null;
}

export default function AppelFondsPaiement({ appel, lignes, isSyndic, canWrite = true, onLignesChange, emailStatusByEmail }: AppelFondsPaiementProps) {
  const supabase = createClient();

  const todayStr = getParisDateInputValue(new Date().toISOString());
  const isOverdue = estEnRetard(appel.date_echeance, todayStr);

  const [payingId, setPayingId] = useState<string | null>(null);
  const [payDate, setPayDate] = useState(todayStr);
  const [toggling, setToggling] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [lots, setLots] = useState<Array<{
    id: string;
    tantiemes: number;
    coproprietaire_id: string | null;
    groupes_repartition?: string[] | null;
    tantiemes_groupes?: Record<string, number> | null;
  }>>([]);

  const ftAlur = appel.montant_fonds_travaux ?? 0;
  const postes = useMemo(
    () => buildAppelPostes({ description: appel.description, montant_fonds_travaux: ftAlur }),
    [appel.description, ftAlur],
  );
  const hasPostes = postes.length > 0;

  useEffect(() => {
    if (!appel.copropriete_id || !hasPostes) return;

    let cancelled = false;

    const fetchLots = async () => {
      const { data } = await supabase
        .from('lots')
        .select('id, tantiemes, coproprietaire_id, groupes_repartition, tantiemes_groupes')
        .eq('copropriete_id', appel.copropriete_id);

      if (cancelled) return;
      setLots((data ?? []).map((lot) => ({
        ...lot,
        coproprietaire_id: lot.coproprietaire_id ?? null,
      })));
    };

    void fetchLots();

    return () => {
      cancelled = true;
    };
  }, [appel.copropriete_id, hasPostes, supabase]);

  const detailByCoproId = useMemo(() => {
    if (!hasPostes || lots.length === 0) return new Map<string, PosteDetail[]>();

    return new Map(
      repartitionParPostesDetailed(appel.montant_total, lots, postes).map((row) => [
        row.copId,
        row.details.map((detail) => ({
          libelle: detail.libelle,
          categorie: detail.categorie ?? null,
          montant: detail.montant,
        })),
      ]),
    );
  }, [appel.montant_total, hasPostes, lots, postes]);

  const getStatut = (l: Ligne): 'paye' | 'impaye' | 'en_attente' => {
    if (l.paye) return 'paye';
    if (isOverdue) return 'impaye';
    return 'en_attente';
  };

  const updateLignesState = (ligneId: string, updates: Partial<Ligne>) => {
    onLignesChange?.(
      lignes.map((current) => (current.id === ligneId ? { ...current, ...updates } : current))
    );
  };

  // Ligne et solde sont mis à jour ensemble côté serveur.
  const setPaiement = async (ligne: Ligne, paye: boolean, datePaiement: string | null) => {
    setToggling(ligne.id);
    setErrorMsg('');

    try {
      const res = await fetch(`/api/appels-de-fonds/${appel.id}/lignes/${ligne.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paye, datePaiement }),
      });
      const result = await res.json() as { message?: string; changed?: boolean; paye?: boolean; datePaiement?: string | null };
      if (!res.ok) {
        setErrorMsg(result.message ?? 'Le paiement n’a pas pu être enregistré.');
        setToggling(null);
        return;
      }

      updateLignesState(ligne.id, { paye: result.paye ?? paye, date_paiement: result.datePaiement ?? null });
      setPayingId(null);
      await revalidateCoproFinance(appel.copropriete_id);
      if (result.changed) {
        const nomCopro = `${ligne.coproprietaires?.prenom ?? ''} ${ligne.coproprietaires?.nom ?? ''}`.trim();
        void logCurrentUserEvent({
          eventType: paye ? 'paiement_confirme' : 'paiement_annule',
          label: `${paye ? 'Paiement reçu' : 'Paiement annulé'} — ${appel.titre} — ${nomCopro}`.trim(),
          coproprieteId: appel.copropriete_id ?? null,
          metadata: {
            appelId: appel.id,
            appelTitre: appel.titre,
            ligneId: ligne.id,
            coproprietaireId: ligne.coproprietaires?.id ?? null,
            coproprietaireNom: nomCopro,
            montant: ligne.montant_du,
            ...(paye ? { datePaiement: result.datePaiement } : {}),
          },
        });
      }
    } catch {
      setErrorMsg('Erreur réseau.');
    }
    setToggling(null);
  };

  const handleConfirmPay = (ligne: Ligne) => setPaiement(ligne, true, payDate || todayStr);
  const handleUnpay = (ligne: Ligne) => setPaiement(ligne, false, null);

  const nbPayes = lignes.filter((l) => l.paye).length;

  return (
    <div className="mt-4 space-y-3">
      {errorMsg && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{errorMsg}</p>
      )}
      {/* ── En-tête ──────────────────────────────────── */}
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
        Répartition — {nbPayes}/{lignes.length} payé(s)
      </p>

      {/* ── Table copropriétaires ─────────────────────── */}
      <div className="border border-gray-200 rounded-xl overflow-hidden">
        {lignes.map((ligne, idx) => {
          const statut = getStatut(ligne);
          const regularisationAjustement = ligne.regularisation_ajustement ?? 0;
          const hasRegularisationAjustement = Math.abs(regularisationAjustement) > 0.0001;
          const nom = ligne.coproprietaires
            ? `${ligne.coproprietaires.prenom} ${ligne.coproprietaires.nom}`
            : 'N/A';
          const isExpanded = expandedId === ligne.id;
          const isPaying = payingId === ligne.id;
          const isToggling = toggling === ligne.id;
          const quotePart = ligne.montant_du - regularisationAjustement;

          return (
            <div
              key={ligne.id}
              className={`${idx > 0 ? 'border-t border-gray-100' : ''} ${statut === 'impaye' ? 'bg-red-50/40' : 'bg-white'}`}
            >
              {/* Ligne principale */}
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 px-4 py-3">
                {/* Icône statut */}
                <div className="shrink-0 w-5">
                  {statut === 'paye' && <CheckCircle size={16} className="text-green-600" />}
                  {statut === 'impaye' && <XCircle size={16} className="text-red-500" />}
                  {statut === 'en_attente' && <Clock size={16} className="text-amber-400" />}
                </div>

                {/* Nom */}
                <div className="flex-1 min-w-[10rem] sm:min-w-0">
                  <span className="text-sm font-medium text-gray-800">{nom}</span>
                  {hasRegularisationAjustement && (
                    <span className="ml-2 text-xs text-indigo-700">
                      · {regularisationAjustement > 0 ? 'solde dû antérieur' : 'avoir'} de {formatEuros(Math.abs(regularisationAjustement))} imputé dans le total dû
                    </span>
                  )}
                  {statut === 'paye' && ligne.date_paiement && (
                    <span className="ml-2 text-xs text-green-600">
                      · payé le {new Date(ligne.date_paiement.slice(0, 10) + 'T00:00:00').toLocaleDateString('fr-FR')}
                    </span>
                  )}
                  {statut === 'impaye' && (
                    <span className="ml-2 text-xs text-red-500 font-semibold">· impayé</span>
                  )}
                </div>

                {/* Colonne statut e-mail (visible uniquement si des envois ont été tracés) */}
                {emailStatusByEmail && (() => {
                  const email = ligne.coproprietaires?.email?.toLowerCase();
                  const emailStatut = email ? emailStatusByEmail[email] : undefined;
                  if (emailStatut === 'ouvert') return (
                    <span className="shrink-0 w-28 inline-flex items-center justify-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold bg-green-100 text-green-700 border border-green-200">
                      <Eye size={9} className="shrink-0" />Avis ouvert
                    </span>
                  );
                  if (emailStatut === 'erreur') return (
                    <span className="shrink-0 w-28 inline-flex items-center justify-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold bg-red-100 text-red-700 border border-red-200">
                      <XCircleErr size={9} className="shrink-0" />Échec d&apos;envoi
                    </span>
                  );
                  if (emailStatut === 'envoyé') return (
                    <span className="shrink-0 w-28 inline-flex items-center justify-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold bg-blue-50 text-blue-600 border border-blue-200">
                      <CheckCircle2 size={9} className="shrink-0" />Avis envoyé
                    </span>
                  );
                  return (
                    <span className="shrink-0 w-28 inline-flex items-center justify-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium text-gray-400 border border-gray-200">
                      Non envoyé
                    </span>
                  );
                })()}

                {/* Montant */}
                <span className={`text-sm font-bold shrink-0 tabular-nums ${
                  statut === 'paye' ? 'text-green-700' :
                  statut === 'impaye' ? 'text-red-700' :
                  'text-gray-900'
                }`}>
                  {formatEuros(ligne.montant_du)}
                </span>

                {/* Bouton détail postes */}
                {hasPostes && (
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : ligne.id)}
                    title="Détail des postes"
                    aria-label={`Détail des postes de ${nom}`}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center text-gray-500 hover:text-indigo-600 transition-colors"
                  >
                    <ReceiptText size={14} />
                  </button>
                )}

                {/* Bouton PDF personnel */}
                <button
                  type="button"
                  title={`Télécharger l'avis de paiement — ${nom}`}
                  onClick={async () => {
                    const { buildAvisPersonnelPDF } = await import('./AppelFondsPDF');
                    const detailPostes = ligne.coproprietaires?.id ? (detailByCoproId.get(ligne.coproprietaires.id) ?? []) : [];
                    const pdf = buildAvisPersonnelPDF(appel, ligne, detailPostes);
                    pdf.save(buildAvisAppelFondsPdfFileName({
                      coproprietaireNom: nom,
                      titreAppel: appel.titre,
                      dateEcheance: appel.date_echeance,
                    }));
                  }}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center text-gray-500 hover:text-blue-600 transition-colors"
                >
                  <FileDown size={14} />
                </button>

                {/* Action syndic */}
                {isSyndic && canWrite && !isPaying && (
                  ligne.montant_du <= 0 ? (
                    <span className="shrink-0 w-28 text-center text-xs text-gray-400">Soldé par crédit</span>
                  ) : ligne.paye ? (
                    <button
                      type="button"
                      onClick={() => handleUnpay(ligne)}
                      disabled={isToggling}
                      className="min-h-8 shrink-0 w-28 text-center text-xs px-2.5 py-1 rounded-lg font-medium bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 transition-colors disabled:opacity-50"
                    >
                      {isToggling ? <Loader2 size={11} className="animate-spin inline" /> : 'Annuler'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => { setPayDate(todayStr); setPayingId(ligne.id); }}
                      disabled={isToggling}
                      className="min-h-8 shrink-0 w-28 text-center text-xs px-2.5 py-1 rounded-lg font-medium bg-green-50 text-green-700 hover:bg-green-100 border border-green-200 transition-colors disabled:opacity-50"
                    >
                      {isToggling ? <Loader2 size={11} className="animate-spin inline" /> : 'Marquer payé'}
                    </button>
                  )
                )}
              </div>

              {/* Date de paiement (inline) */}
              {isPaying && (
                <div className="flex items-center gap-2 px-4 pb-3 pl-11 bg-green-50/60 border-t border-green-100 flex-wrap [&_button]:min-h-8 [&_input]:min-h-8 [&_button]:min-w-8">
                  <span className="text-xs text-gray-600 shrink-0">Date de paiement :</span>
                  <input
                    type="date"
                    value={payDate}
                    max={todayStr}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="rounded-lg border border-gray-300 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-green-400"
                  />
                  <span className="text-xs text-gray-400 italic">(facultatif — aujourd&apos;hui par défaut)</span>
                  <button
                    type="button"
                    onClick={() => handleConfirmPay(ligne)}
                    disabled={isToggling}
                    className="text-xs px-3 py-1 rounded-lg bg-green-600 hover:bg-green-700 text-white font-semibold disabled:opacity-50 transition-colors"
                  >
                    {isToggling ? <Loader2 size={11} className="animate-spin inline" /> : 'Confirmer'}
                  </button>
                  <button type="button" onClick={() => setPayingId(null)} className="text-gray-400 hover:text-gray-600">
                    <X size={14} />
                  </button>
                </div>
              )}

              {/* Détail postes (expandable) */}
              {isExpanded && hasPostes && (
                <div className="border-t border-indigo-100 bg-indigo-50/30 px-4 py-3">
                  <p className="text-xs font-semibold text-indigo-700 mb-2">
                    Détail des postes — part de {nom}
                    <span className="ml-2 font-normal text-gray-400">
                      ({((quotePart / appel.montant_total) * 100).toFixed(1)}&nbsp;% du budget)
                    </span>
                  </p>
                  <div className="space-y-1">
                    {buildPersonalDetailRows(appel, ligne, ligne.coproprietaires?.id ? detailByCoproId.get(ligne.coproprietaires.id) : undefined).map((poste, i) => (
                      <div key={`${poste.libelle}-${i}`} className="flex items-center justify-between text-xs bg-white rounded-lg px-3 py-1.5 border border-indigo-100">
                        <div>
                          <span className="font-medium text-gray-800">{poste.libelle}</span>
                          <span className="ml-2 text-gray-400">
                            {LABELS_CATEGORIE[(poste.categorie ?? 'autre') as keyof typeof LABELS_CATEGORIE] ?? (poste.categorie ?? 'Autre')}
                          </span>
                        </div>
                        <span className="font-bold text-indigo-700 tabular-nums">{formatEuros(poste.montant)}</span>
                      </div>
                    ))}
                    <div className="flex items-center justify-between text-xs font-bold px-3 pt-1">
                      <span className="text-gray-600">Total</span>
                      <span className="text-indigo-800 tabular-nums">{formatEuros(ligne.montant_du)}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpandedId(null)}
                    className="mt-2 text-xs text-indigo-400 hover:text-indigo-600 flex items-center gap-1"
                  >
                    <ChevronUp size={11} /> Réduire
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

