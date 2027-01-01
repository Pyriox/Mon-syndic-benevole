'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronUp, AlertTriangle, Link2, Mail, Loader2, CalendarCheck2, RefreshCw, Send, Trash2 } from 'lucide-react';
import Badge from '@/components/ui/Badge';
import {
  formatEuros,
  formatDate,
  formatTime,
  formatRepartitionScope,
  LABELS_CATEGORIE,
  repartitionParPostesDetailed,
} from '@/lib/utils';
import { buildAppelPostes, estEnRetard, isFondsTravauxPoste } from '@/lib/appel-repartition';
import { anneeCourante, aujourdhuiParis, exerciceAppel } from '@/lib/exercice';
import { createClient } from '@/lib/supabase/lazy-client';
import { revalidateCoproFinance } from '@/lib/actions/revalidate-copro-finance';
import { buildAvisAppelFondsPdfDisplayName, buildAvisAppelFondsPdfFileName } from '@/lib/pdf-filenames';
import dynamic from 'next/dynamic';
import type { AvisPersonnelInput, PersonalPosteDetail } from './AppelFondsPDF';
const AppelFondsPDF = dynamic(() => import('./AppelFondsPDF'), { ssr: false });
import AppelFondsPaiement, { type Ligne } from './AppelFondsPaiement';
import TermTooltip from '@/components/ui/TermTooltip';

interface Poste {
  libelle: string;
  categorie: string;
  montant: number;
  repartition_type?: 'generale' | 'groupe' | null;
  repartition_cible?: string | null;
}

const LABELS_TYPE_APPEL: Record<string, string> = {
  budget_previsionnel: 'Budget prévisionnel',
  revision_budget: 'Révision budgétaire',
  fonds_travaux: 'Fonds de travaux',
  revision_fonds_travaux: 'Révision fonds de travaux',
  exceptionnel: 'Appel exceptionnel',
};

interface AppelCardProps {
  appel: {
    id: string;
    titre: string;
    montant_total: number;
    date_echeance: string;
    description?: string | null;
    copropriete_id?: string;
    type_appel?: string | null;
    ag_resolution_id?: string | null;
    emailed_at?: string | null;
    statut?: string | null;
    coproprietes?: { nom: string } | null;
    montant_fonds_travaux?: number | null;
    exercice?: number | null;
  };
  lignes: Ligne[];
  postes: Poste[] | null;
  isSyndic: boolean;
  canWrite?: boolean;
  emailStats?: { opened: number; errors: number; sent: number } | null;
  emailStatusByEmail?: Record<string, 'ouvert' | 'envoyé' | 'erreur'> | null;
}

export default function AppelFondsCard({ appel, lignes, postes, isSyndic, canWrite = true, emailStatusByEmail }: AppelCardProps) {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendMsg, setSendMsg] = useState('');
  const [sendOk, setSendOk] = useState<boolean | null>(null);
  const [statut, setStatut] = useState(appel.statut ?? null);
  const [emailedAt, setEmailedAt] = useState<string | null>(appel.emailed_at ?? null);
  const [localEmailStatusByEmail, setLocalEmailStatusByEmail] = useState<Record<string, 'ouvert' | 'envoyé' | 'erreur'> | null>(emailStatusByEmail ?? null);
  const [localLignes, setLocalLignes] = useState<Ligne[]>(lignes);
  const [regenerating, setRegenerating] = useState(false);
  const [regenMsg, setRegenMsg] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [publishMsg, setPublishMsg] = useState('');
  const [publishOk, setPublishOk] = useState<boolean | null>(null);
  const [showPublishEmailPrompt, setShowPublishEmailPrompt] = useState(false);
  const [showEmailConfirm, setShowEmailConfirm] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteMsg, setDeleteMsg] = useState('');
  const router = useRouter();
  const supabase = createClient();
  const currentStatut = statut ?? appel.statut;
  const isCancelled = currentStatut === 'annulee';
  const canEditCall = isSyndic && canWrite && !isCancelled;
  const exercice = exerciceAppel(appel);

  // Nouvelles données serveur (router.refresh) : réaligner l'état local pendant le rendu.
  const [serverProps, setServerProps] = useState({ appel, lignes, emailStatusByEmail });
  if (
    serverProps.appel.statut !== appel.statut
    || serverProps.appel.emailed_at !== appel.emailed_at
    || serverProps.lignes !== lignes
    || serverProps.emailStatusByEmail !== emailStatusByEmail
  ) {
    setServerProps({ appel, lignes, emailStatusByEmail });
    setStatut(appel.statut ?? null);
    setEmailedAt(appel.emailed_at ?? null);
    setLocalEmailStatusByEmail(emailStatusByEmail ?? null);
    setLocalLignes(lignes);
  }

  const displayedNbPayes = localLignes.filter((ligne) => ligne.paye).length;
  const nbNonPayes = localLignes.length - displayedNbPayes;
  const displayedNbImpayes = !isCancelled && estEnRetard(appel.date_echeance, aujourdhuiParis()) ? nbNonPayes : 0;
  // Avancement en montant : une petite quote-part ne pèse pas autant qu'une grande.
  const totalLignes = localLignes.reduce((sum, ligne) => sum + ligne.montant_du, 0);
  const totalPaye = localLignes.reduce((sum, ligne) => sum + (ligne.paye ? ligne.montant_du : 0), 0);
  const displayedPctPaye = totalLignes > 0
    ? Math.round((totalPaye / totalLignes) * 100)
    : localLignes.length > 0 && nbNonPayes === 0 ? 100 : 0;

  const handleDelete = async () => {
    setDeleting(true);
    setDeleteMsg('');
    try {
      const res = await fetch(`/api/appels-de-fonds/${appel.id}`, { method: 'DELETE' });
      const json = await res.json();
      if (res.ok) {
        await revalidateCoproFinance(appel.copropriete_id);
        router.refresh();
      } else {
        setDeleteMsg(json.message ?? 'Erreur lors de la suppression.');
        setShowDeleteConfirm(false);
      }
    } catch {
      setDeleteMsg('Erreur réseau.');
      setShowDeleteConfirm(false);
    }
    setDeleting(false);
  };

  const handlePublish = async () => {
    setPublishing(true);
    setPublishMsg('');
    setPublishOk(null);
    setShowPublishEmailPrompt(false);
    try {
      const res = await fetch(`/api/appels-de-fonds/${appel.id}/publier`, { method: 'POST' });
      const json = await res.json() as { message?: string; sent?: number; promptEmailSend?: boolean };
      setPublishMsg(json.message ?? (res.ok ? 'Émis avec succès' : 'Erreur'));
      setPublishOk(res.ok);
      if (res.ok) {
        setStatut('publie');
        if ((json.sent ?? 0) > 0) {
          setEmailedAt(new Date().toISOString());
        }
        const mappedLignes = await reloadLignes();
        const saveResult = await saveToDocuments(mappedLignes);
        if (!saveResult.ok) {
          setPublishMsg((prev) => `${prev} (publication OK, archivage impossible: ${saveResult.error})`);
        }
        await revalidateCoproFinance(appel.copropriete_id);
        if (json.promptEmailSend) {
          setShowPublishEmailPrompt(true);
        }
      }
    } catch {
      setPublishMsg('Erreur réseau.');
      setPublishOk(false);
    }
    setPublishing(false);
  };

  const reloadLignes = async (): Promise<Ligne[]> => {
    const { data } = await supabase
      .from('lignes_appels_de_fonds')
      .select('id, montant_du, regularisation_ajustement, paye, date_paiement, coproprietaires(id, nom, prenom, email)')
      .eq('appel_de_fonds_id', appel.id);
    const mapped: Ligne[] = (data ?? []).map((ligne) => {
      const copro = Array.isArray(ligne.coproprietaires) ? ligne.coproprietaires[0] ?? null : ligne.coproprietaires;
      return { ...ligne, coproprietaires: copro as Ligne['coproprietaires'] };
    });
    setLocalLignes(mapped);
    return mapped;
  };

  const handleRegenerate = async () => {
    setRegenerating(true);
    setRegenMsg('');
    try {
      const res = await fetch(`/api/appels-de-fonds/${appel.id}/regenerer`, { method: 'POST' });
      const json = await res.json() as { message?: string };
      if (!res.ok) {
        setRegenMsg(json.message ?? 'Erreur lors du calcul de la répartition.');
      } else {
        await reloadLignes();
        setRegenMsg(json.message ?? 'Répartition recalculée.');
        await revalidateCoproFinance(appel.copropriete_id);
        router.refresh();
      }
    } catch {
      setRegenMsg('Erreur réseau.');
    }
    setRegenerating(false);
  };

  const saveToDocuments = async (freshLignes?: Ligne[]): Promise<{ ok: boolean; error?: string }> => {
    try {
      const { buildAvisPersonnelPDF } = await import('./AppelFondsPDF');
      const effectiveLignes = freshLignes ?? localLignes;
      if (!appel.copropriete_id) return { ok: false, error: 'Copropriété introuvable pour archiver les avis.' };

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return { ok: false, error: 'Session expirée. Reconnectez-vous pour archiver les avis.' };

      // Trouver ou créer le dossier racine "Appels de fonds"
      // limit(1) : un doublon existant ne doit pas en faire créer un nouveau.
      let { data: dossier } = await supabase
        .from('document_dossiers')
        .select('id')
        .eq('nom', 'Appels de fonds')
        .eq('syndic_id', user.id)
        .is('parent_id', null)
        .limit(1)
        .maybeSingle();

      if (!dossier) {
        const { data: created } = await supabase
          .from('document_dossiers')
          .insert({ nom: 'Appels de fonds', is_default: true, syndic_id: user.id, parent_id: null } as never)
          .select('id')
          .single();
        dossier = created;
      }

      // Trouver ou créer le sous-dossier de l'année (ex: "2026")
      const annee = appel.date_echeance?.slice(0, 4) || String(anneeCourante());

      let targetDossierId: string | null = dossier?.id ?? null;
      if (dossier?.id) {
        let { data: yearDossier } = await supabase
          .from('document_dossiers')
          .select('id')
          .eq('nom', annee)
          .eq('syndic_id', user.id)
          .eq('parent_id', dossier.id)
          .limit(1)
          .maybeSingle();

        if (!yearDossier) {
          const { data: created } = await supabase
            .from('document_dossiers')
            .insert({ nom: annee, is_default: false, syndic_id: user.id, parent_id: dossier.id } as never)
            .select('id')
            .single();
          yearDossier = created;
        }
        targetDossierId = yearDossier?.id ?? dossier.id;
      }

      const appelForPDF: AvisPersonnelInput = {
        titre: appel.titre,
        montant_total: appel.montant_total,
        date_echeance: appel.date_echeance,
        coproprietes: appel.coproprietes,
        description: appel.description,
        montant_fonds_travaux: appel.montant_fonds_travaux,
      };

      const postesPourDetail = buildAppelPostes(appel);

      let detailsByCoproId = new Map<string, PersonalPosteDetail[]>();
      if (appel.copropriete_id && postesPourDetail.length > 0) {
        const { data: lots } = await supabase
          .from('lots')
          .select('id, tantiemes, coproprietaire_id, groupes_repartition, tantiemes_groupes')
          .eq('copropriete_id', appel.copropriete_id);

        detailsByCoproId = new Map(
          repartitionParPostesDetailed(appel.montant_total, (lots ?? []).map((lot) => ({
            ...lot,
            coproprietaire_id: lot.coproprietaire_id ?? null,
          })), postesPourDetail).map((row) => [
            row.copId,
            row.details.map((detail) => ({
              libelle: detail.libelle,
              categorie: detail.categorie ?? null,
              montant: detail.montant,
            })),
          ]),
        );
      }

      // Un nouvel envoi n'ajoute pas un second exemplaire des avis déjà archivés.
      const { data: archives } = await supabase
        .from('documents')
        .select('nom, coproprietaire_id')
        .eq('copropriete_id', appel.copropriete_id);
      const dejaArchives = new Set((archives ?? []).map((doc) => `${doc.coproprietaire_id}|${doc.nom}`));

      // Générer et archiver un avis individuel pour chaque copropriétaire
      let echecs = 0;
      let dernierEchec = '';
      for (const ligne of effectiveLignes) {
        if (!ligne.coproprietaires?.id) continue;

        const coproprietaireNom = `${ligne.coproprietaires.prenom} ${ligne.coproprietaires.nom}`.trim();
        const nomDocument = buildAvisAppelFondsPdfDisplayName({
          coproprietaireNom,
          titreAppel: appel.titre,
          dateEcheance: appel.date_echeance,
        });
        if (dejaArchives.has(`${ligne.coproprietaires.id}|${nomDocument}`)) continue;

        const pdfDoc = buildAvisPersonnelPDF(
          appelForPDF,
          ligne,
          detailsByCoproId.get(ligne.coproprietaires.id) ?? [],
        );
        const pdfBlob = pdfDoc.output('blob');
        const file = new File([pdfBlob], buildAvisAppelFondsPdfFileName({
          coproprietaireNom,
          titreAppel: appel.titre,
          dateEcheance: appel.date_echeance,
        }), { type: 'application/pdf' });
        const form = new FormData();
        form.append('file', file);
        form.append('nom', nomDocument);
        form.append('type', 'autre');
        form.append('copropriete_id', appel.copropriete_id);
        if (targetDossierId) form.append('dossier_id', targetDossierId);
        form.append('coproprietaire_id', ligne.coproprietaires.id);

        const uploadRes = await fetch('/api/upload-document', { method: 'POST', body: form });
        if (!uploadRes.ok) {
          const payload = await uploadRes.json().catch(() => ({})) as { error?: string };
          echecs++;
          dernierEchec = payload.error ?? 'Échec de l\'archivage dans Documents.';
        }
      }

      return echecs > 0 ? { ok: false, error: `${echecs} avis non archivé(s) : ${dernierEchec}` } : { ok: true };
    } catch {
      return { ok: false, error: 'Erreur technique lors de l’archivage dans Documents.' };
    }
  };

  const handleSendEmails = async () => {
    setShowEmailConfirm(false);
    setShowPublishEmailPrompt(false);
    setSending(true);
    setSendMsg('');
    setSendOk(null);
    try {
      const res = await fetch(`/api/appels-de-fonds/${appel.id}/envoyer`, { method: 'POST' });
      const json = await res.json();
      setSendMsg(json.message ?? 'Envoyé');
      setSendOk(res.ok);
      if (res.ok && (json.sent ?? 0) > 0) {
        setEmailedAt(new Date().toISOString());
        // Optimisme : marquer les impayés comme "envoyé"
        const optimistic: Record<string, 'envoyé'> = {};
        for (const l of localLignes) {
          const email = l.coproprietaires?.email?.toLowerCase();
          if (!l.paye && email) optimistic[email] = 'envoyé';
        }
        setLocalEmailStatusByEmail((previous) => ({ ...previous, ...optimistic }));
        const saveResult = await saveToDocuments();
        if (!saveResult.ok) {
          setSendMsg((prev) => `${prev} (envoi OK, archivage impossible: ${saveResult.error})`);
        }
      }
    } catch {
      setSendMsg("Erreur réseau lors de l'envoi.");
      setSendOk(false);
    }
    setSending(false);
  };

  const typeAppel = appel.type_appel;
  const barColor = displayedPctPaye === 100 ? 'bg-green-500' : displayedNbImpayes > 0 ? 'bg-red-500' : 'bg-blue-500';

  return (
    <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
      {/* ── En-tête compact ─────────────────────────────────── */}
      <div className="px-5 py-4">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:gap-3">
          {/* Infos principales */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <span className="font-semibold text-gray-900 break-words min-w-0">{appel.titre}</span>

              {exercice !== null && exercice !== Number(appel.date_echeance.slice(0, 4)) && (
                <span className="inline-flex text-[11px] px-2 py-0.5 rounded-full font-medium shrink-0 bg-slate-100 text-slate-700">
                  Exercice {exercice}
                </span>
              )}
              {typeAppel && (
                <span className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full font-medium shrink-0 ${
                  typeAppel === 'exceptionnel' ? 'bg-amber-100 text-amber-700' : 'bg-blue-100 text-blue-700'
                }`}>
                  {typeAppel === 'exceptionnel' ? <AlertTriangle size={9} /> : <Link2 size={9} />}
                  {LABELS_TYPE_APPEL[typeAppel] ?? typeAppel}
                </span>
              )}

              {displayedNbImpayes > 0 && (
                <Badge variant="danger">{displayedNbImpayes} impayé{displayedNbImpayes > 1 ? 's' : ''}</Badge>
              )}

              {isCancelled && (
                <Badge variant="warning">Annulé</Badge>
              )}
            </div>

            {/* Montant + échéance sur une ligne */}
            <div className="flex items-center gap-3 text-sm flex-wrap">
              <span className="font-bold text-gray-900">{formatEuros(appel.montant_total)}</span>
              <span className="text-gray-300">·</span>
              <span className="text-gray-500">Échéance <span className="text-gray-700 font-medium">{formatDate(appel.date_echeance)}</span></span>
              {localLignes.length > 0 && (
                <>
                  <span className="text-gray-300">·</span>
                  <span className="text-gray-500">{displayedNbPayes}/{localLignes.length} payé{displayedNbPayes > 1 ? 's' : ''}</span>
                </>
              )}
            </div>

            {/* Barre de progression */}
            {localLignes.length > 0 && (
              <div className="mt-2.5 w-full bg-gray-200 rounded-full h-2">
                <div className={`h-2 rounded-full transition-all ${barColor}`} style={{ width: `${Math.max(displayedPctPaye, displayedPctPaye > 0 ? 2 : 0)}%` }} />
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="flex items-center gap-1 flex-wrap sm:shrink-0 sm:flex-nowrap">
            {canEditCall && (
              currentStatut === 'brouillon' ? (
                <button
                  type="button"
                  onClick={handlePublish}
                  disabled={publishing}
                  title="Générer la répartition et envoyer les avis aux copropriétaires"
                  className="inline-flex min-h-8 items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-green-600 text-white hover:bg-green-700 transition-colors disabled:opacity-50"
                >
                  {publishing ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                  <span>{publishing ? 'Émission…' : 'Émettre'}</span>
                </button>
              ) : nbNonPayes > 0 ? (
                <button
                  type="button"
                  onClick={() => setShowEmailConfirm(true)}
                  disabled={sending}
                  title={emailedAt ? `Renvoyer (envoyé le ${formatDate(emailedAt)})` : 'Envoyer les avis par e-mail'}
                  className={`inline-flex min-h-8 items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-50 ${
                    emailedAt
                      ? 'bg-indigo-50 text-indigo-600 hover:bg-indigo-100 border border-indigo-200'
                      : 'bg-blue-50 text-blue-600 hover:bg-blue-100 border border-blue-200'
                  }`}
                >
                  {sending ? <Loader2 size={13} className="animate-spin" /> : <Mail size={13} />}
                  <span>{sending ? 'Envoi…' : emailedAt ? 'Renvoyer' : 'Envoyer'}</span>
                </button>
              ) : null
            )}
            {isSyndic && (
              <AppelFondsPDF appel={{ ...appel, statut: currentStatut, lignes_appels_de_fonds: localLignes }} />
            )}
            {canEditCall && (
              <button
                type="button"
                onClick={() => { setShowDeleteConfirm(true); setDeleteMsg(''); }}
                title={currentStatut === 'brouillon' ? 'Supprimer cet appel de fonds' : 'Annuler cet appel de fonds'}
                className="inline-flex h-8 w-8 items-center justify-center text-gray-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
              >
                <Trash2 size={15} />
              </button>
            )}
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="flex min-h-8 items-center gap-1 text-xs font-medium text-gray-400 hover:text-gray-700 px-2 py-1.5 rounded-lg hover:bg-gray-50 transition-colors"
            >
              {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              {open ? 'Réduire' : 'Détail'}
            </button>
          </div>
        </div>
      </div>

      {/* ── Confirmation suppression ──────────────────────── */}
      {showDeleteConfirm && (
        <div className="mx-5 mb-3 flex flex-wrap items-center justify-between gap-3 bg-red-50 border border-red-200 rounded-xl px-4 py-3 [&_button]:min-h-8">
          <div className="flex items-center gap-2 text-sm text-red-800">
            <Trash2 size={15} className="shrink-0 text-red-500" />
            <span>
              {currentStatut === 'publie' || currentStatut === 'confirme'
                ? <>Annuler « <strong>{appel.titre}</strong> » ? Les sommes impayées sont retirées des soldes, les paiements déjà enregistrés deviennent un avoir (imputé sur le prochain appel) et l&apos;appel reste dans l&apos;historique.</>
                : <>Supprimer l&apos;appel en préparation « <strong>{appel.titre}</strong> » ? Cette action est irréversible.</>
              }
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className="text-xs font-semibold text-white bg-red-600 hover:bg-red-700 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50"
            >
              {deleting ? <Loader2 size={11} className="animate-spin inline" /> : currentStatut === 'brouillon' ? 'Supprimer' : 'Annuler l\'appel'}
            </button>
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(false)}
              className="text-xs font-medium text-gray-500 hover:text-gray-700 px-2 py-1.5 rounded-lg hover:bg-gray-100 transition-colors"
            >
              Annuler
            </button>
          </div>
        </div>
      )}

      {/* ── Erreur suppression ───────────────────────────────── */}
      {deleteMsg && (
        <div className="mx-5 mb-3 text-xs rounded-lg px-3 py-2 border bg-red-50 text-red-700 border-red-200">
          {deleteMsg}
        </div>
      )}

      {/* ── Feedback publication ─────────────────────────────── */}
      {publishMsg && (
        <div className={`mx-5 mb-3 text-xs rounded-lg px-3 py-2 border ${
          publishOk ? 'bg-green-50 text-green-700 border-green-200' : 'bg-red-50 text-red-700 border-red-200'
        }`}>
          {publishMsg}
        </div>
      )}

      {showPublishEmailPrompt && !sending && (
        <div className="mx-5 mb-3 flex flex-wrap items-center justify-between gap-3 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 [&_button]:min-h-8">
          <div className="flex items-center gap-2 text-sm text-amber-900">
            <CalendarCheck2 size={15} className="shrink-0 text-amber-600" />
            <span>
              L&apos;échéance est à 30 jours. Envoyer maintenant l&apos;avis à{' '}
              <strong>{nbNonPayes} copropriétaire{nbNonPayes > 1 ? 's' : ''}</strong> ?
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSendEmails}
              className="text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 px-3 py-1.5 rounded-lg transition-colors"
            >
              Envoyer maintenant
            </button>
            <button
              type="button"
              onClick={() => {
                setShowPublishEmailPrompt(false);
              }}
              className="text-xs font-medium text-gray-500 hover:text-gray-700 px-2 py-1.5 rounded-lg hover:bg-gray-100 transition-colors"
            >
              Plus tard
            </button>
          </div>
        </div>
      )}

      {/* ── Confirmation envoi email ─────────────────────────── */}
      {showEmailConfirm && !sending && (
        <div className="mx-5 mb-3 flex flex-wrap items-center justify-between gap-3 bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 [&_button]:min-h-8">
          <div className="flex items-center gap-2 text-sm text-blue-800">
            <Mail size={15} className="shrink-0 text-blue-600" />
            <span>
              Envoyer les avis de paiement à{' '}
              <strong>{nbNonPayes} copropriétaire{nbNonPayes > 1 ? 's' : ''}</strong> ?
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSendEmails}
              className="text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 px-3 py-1.5 rounded-lg transition-colors"
            >
              Confirmer
            </button>
            <button
              type="button"
              onClick={() => setShowEmailConfirm(false)}
              className="text-xs font-medium text-gray-500 hover:text-gray-700 px-2 py-1.5 rounded-lg hover:bg-gray-100 transition-colors"
            >
              Annuler
            </button>
          </div>
        </div>
      )}

      {/* ── Feedback email ───────────────────────────────────── */}
      {sendMsg && (
        <div className={`mx-5 mb-3 text-xs rounded-lg px-3 py-2 border ${sendOk ? 'bg-green-50 text-green-700 border-green-200' : 'bg-red-50 text-red-700 border-red-200'}`}>
          {sendMsg}
        </div>
      )}
      {emailedAt && !sendMsg && (
        <div className="mx-5 mb-3 flex items-center gap-1.5 text-xs text-indigo-500">
          <CalendarCheck2 size={12} className="shrink-0" />
          <span>Envoyé le {formatDate(emailedAt)} à {formatTime(emailedAt)}</span>
        </div>
      )}

      {/* ── Section dépliable ────────────────────────────────── */}
      {open && (
        <div className="border-t border-gray-100 px-5 py-4 space-y-4 bg-gray-50/50">
          {/* Postes de charges */}
          {postes && postes.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2"><TermTooltip term="postes">Postes de charges</TermTooltip></p>
              <div className="border border-gray-200 rounded-xl overflow-hidden">
                {postes.map((p, i) => (
                  <div key={i} className={`flex items-center justify-between px-3 py-2 text-xs ${i > 0 ? 'border-t border-gray-100' : ''} bg-white`}>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-medium text-gray-800 break-words min-w-0">{p.libelle}</span>
                        <span className="text-gray-400 shrink-0">
                          {LABELS_CATEGORIE[p.categorie as keyof typeof LABELS_CATEGORIE] ?? p.categorie}
                        </span>
                      </div>
                      <div className="text-[10px] text-gray-400">{formatRepartitionScope(p.repartition_type, p.repartition_cible)}</div>
                    </div>
                    <span className="font-semibold text-gray-900 tabular-nums shrink-0 ml-3">{formatEuros(p.montant)}</span>
                  </div>
                ))}
                {(appel.montant_fonds_travaux ?? 0) > 0 && !postes.some(isFondsTravauxPoste) && (
                  <div className="flex items-center justify-between px-3 py-2 text-xs border-t border-amber-100 bg-amber-50">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-medium text-amber-800"><TermTooltip term="fonds_travaux">Fonds travaux ALUR</TermTooltip></span>
                      <span className="text-amber-500 shrink-0">Fonds travaux</span>
                    </div>
                    <span className="font-semibold text-amber-700 tabular-nums shrink-0 ml-3">{formatEuros(appel.montant_fonds_travaux!)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between px-3 py-2 text-xs border-t border-gray-200 bg-gray-50 font-semibold">
                  <span className="text-gray-600">Total</span>
                  <span className="text-blue-700 tabular-nums">{formatEuros(appel.montant_total)}</span>
                </div>
              </div>
            </div>
          )}

          {/* Suivi paiements */}
          {localLignes.length === 0 ? (
            <div className="text-center py-4 space-y-3">
              {regenerating ? (
                <div className="flex items-center justify-center gap-2 text-sm text-gray-500">
                  <Loader2 size={14} className="animate-spin" />
                  <span>Génération de la répartition…</span>
                </div>
              ) : currentStatut === 'brouillon' ? (
                <p className="text-sm text-gray-400">
                  La répartition sera générée automatiquement lors de l’émission.
                </p>
              ) : (
                <>
                  <p className="text-sm text-gray-400">
                    Aucune répartition générée.
                  </p>
                  {canEditCall && (
                    <button
                      type="button"
                      onClick={handleRegenerate}
                      disabled={regenerating}
                      className="inline-flex items-center gap-2 text-sm font-medium text-blue-600 hover:text-blue-800 disabled:opacity-50 transition-colors"
                    >
                      <RefreshCw size={14} />
                      Régénérer
                    </button>
                  )}
                </>
              )}
              {regenMsg && (
                <p className="text-xs text-red-600">{regenMsg}</p>
              )}
            </div>
          ) : (
            <AppelFondsPaiement
              appel={appel}
              lignes={localLignes}
              isSyndic={isSyndic}
              canWrite={canWrite && !isCancelled}
              onLignesChange={setLocalLignes}
              emailStatusByEmail={isSyndic ? localEmailStatusByEmail : null}
            />
          )}
        </div>
      )}
    </div>
  );
}
