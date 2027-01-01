// ============================================================
// Client Component : Changement de statut d'une AG
// creation  → planifiee : valider la planification
// planifiee → en_cours  : lancer l'AG (feuille de présence)
// en_cours  → terminee  : clôturer
// planifiee → annulee   : annuler (avec trace)
// ============================================================
'use client';

import { useState, useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/lazy-client';
import { logCurrentUserEvent } from '@/lib/actions/log-user-event';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import {
  formatDateTime,
  getParisDateInputValue,
  getParisTimeInputValue,
  toParisISOString,
} from '@/lib/utils';
import { joursFrancsAvantAg } from '@/lib/ag-votes';
import { CheckCircle, Trash2, XCircle, Send, CalendarCheck, Pencil, Video, AlertTriangle, Mail } from 'lucide-react';
import LancerAGModal from './LancerAGModal';

type EmailSendSummary = {
  level: 'success' | 'warning' | 'error';
  message: string;
  details: string[];
};

type AgEmailStatut = 'ouvert' | 'envoyé' | 'erreur';
type AgRecipient = { id: string; nom: string; prenom: string; email: string };

// ---- Modification de la date/heure et du lieu ----
export function AGEditInfos({ agId, dateAg, lieu, coproprieteId }: { agId: string; dateAg: string; lieu: string | null; coproprieteId: string }) {
  const router = useRouter();
  const supabase = createClient();
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const initialTime = getParisTimeInputValue(dateAg);
  const [dateVal,   setDateVal]   = useState(getParisDateInputValue(dateAg));
  const [heureVal,  setHeureVal]  = useState(initialTime.hour);
  const [minuteVal, setMinuteVal] = useState(initialTime.minute);
  const [isVisio,   setIsVisio]   = useState(lieu === 'Visioconférence');
  const [lieuVal,   setLieuVal]   = useState(lieu === 'Visioconférence' ? '' : (lieu ?? ''));

  const handleSave = async () => {
    if (!dateVal) { setError('La date est requise.'); return; }
    setLoading(true);
    setError('');
    const newLieu = isVisio ? 'Visioconférence' : lieuVal.trim() || null;
    const { data, error: dbError } = await supabase
      .from('assemblees_generales')
      .update({
        date_ag: toParisISOString(dateVal, heureVal, minuteVal),
        lieu: newLieu,
      })
      .eq('id', agId)
      .in('statut', ['creation', 'planifiee'])
      .is('convocation_envoyee_le', null)
      .is('convocation_recommandee_le', null)
      .select('id');
    if (dbError) { setError(dbError.message); setLoading(false); return; }
    if (!data || data.length === 0) {
      setError('Cette AG est déjà lancée. La modification est bloquée.');
      setLoading(false);
      return;
    }
    logCurrentUserEvent({ eventType: 'ag_updated', label: `AG modifiée — date/lieu`, coproprieteId, metadata: { agId } }).catch(() => undefined);
    setIsOpen(false);
    router.refresh();
    setLoading(false);
  };

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className="flex min-h-9 items-center gap-1.5 text-xs text-gray-400 hover:text-blue-600 transition-colors"
        title="Modifier la date et le lieu"
      >
        <Pencil size={13} /> Modifier date / lieu
      </button>

      <Modal isOpen={isOpen} onClose={() => setIsOpen(false)} title="Modifier la date et le lieu" size="sm">
        <div className="space-y-4">
          {/* Date & heure */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Date et heure <span className="text-red-500">*</span>
            </label>
            <div className="flex gap-2">
              <input
                type="date"
                value={dateVal}
                onChange={(e) => setDateVal(e.target.value)}
                required
                className="flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 hover:border-gray-400 transition-colors"
              />
              <select value={heureVal} onChange={(e) => setHeureVal(e.target.value)}
                className="w-[5.5rem] rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500">
                {Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')).map((h) => (
                  <option key={h} value={h}>{h}h</option>
                ))}
              </select>
              <select value={minuteVal} onChange={(e) => setMinuteVal(e.target.value)}
                className="w-[5.5rem] rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500">
                {['00','05','10','15','20','25','30','35','40','45','50','55'].map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Lieu */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Lieu</label>
            <div className="flex items-center gap-3 mb-2">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input type="checkbox" checked={isVisio} onChange={(e) => setIsVisio(e.target.checked)}
                  className="rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
                <Video size={14} className="text-blue-500" />
                <span className="text-sm text-gray-700">Visioconférence</span>
              </label>
            </div>
            {!isVisio && (
              <input type="text" value={lieuVal} onChange={(e) => setLieuVal(e.target.value)}
                placeholder="Salle des fêtes, 12 rue de la Paix, Paris"
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500" />
            )}
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex gap-3 pt-1">
            <Button onClick={handleSave} loading={loading}>Enregistrer</Button>
            <Button variant="secondary" onClick={() => setIsOpen(false)}>Annuler</Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

// ---- Suppression définitive (seulement en statut 'creation') ----
export function AGDelete({ agId }: { agId: string }) {
  const router = useRouter();
  const supabase = createClient();
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleDelete = async () => {
    setLoading(true);
    setError('');

    const { data: ag, error: agError } = await supabase
      .from('assemblees_generales')
      .select('id')
      .eq('id', agId)
      .eq('statut', 'creation')
      .is('convocation_envoyee_le', null)
      .maybeSingle();

    if (agError || !ag) {
      setError('Cette AG ne peut plus être supprimée. Utilisez l\'annulation tracée.');
      setLoading(false);
      return;
    }

    await supabase.from('resolutions').delete().eq('ag_id', agId);
    await supabase.from('assemblees_generales').delete().eq('id', agId).eq('statut', 'creation');
    router.push('/assemblees');
  };

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className="flex min-h-9 items-center gap-1.5 text-xs text-gray-400 hover:text-red-600 transition-colors"
        title="Supprimer cette AG"
      >
        <Trash2 size={13} />
        Supprimer l&apos;AG
      </button>

      <Modal isOpen={isOpen} onClose={() => setIsOpen(false)} title="Supprimer l'assemblée générale" size="sm">
        <div className="space-y-4">
          <div className="flex items-start gap-3 p-3 bg-red-50 rounded-lg border border-red-100">
            <AlertTriangle size={18} className="text-red-600 shrink-0 mt-0.5" />
            <p className="text-sm text-red-700">
              Cette action est <strong>irréversible</strong>. Toutes les résolutions associées seront également supprimées.
            </p>
          </div>
          <p className="text-sm text-gray-600">Êtes-vous sûr de vouloir supprimer cette assemblée générale ?</p>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex gap-3 pt-1">
            <Button variant="danger" loading={loading} onClick={handleDelete}>
              <Trash2 size={14} /> Supprimer définitivement
            </Button>
            <Button variant="secondary" onClick={() => setIsOpen(false)}>Annuler</Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

// ---- Annulation (seulement en statut 'planifiee' — garde une trace) ----
export function AGAnnuler({ agId }: { agId: string }) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleAnnuler = async () => {
    setLoading(true);
    setError('');
    const res = await fetch(`/api/ag/${agId}/annuler`, { method: 'POST' });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(payload.message ?? 'Impossible d\'annuler cette AG.');
      setLoading(false);
      return;
    }
    if (payload.message) window.alert(payload.message);
    router.refresh();
    setLoading(false);
    setIsOpen(false);
  };

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className="flex min-h-9 items-center gap-1.5 text-xs text-gray-400 hover:text-red-600 transition-colors"
        title="Annuler cette AG"
      >
        <XCircle size={13} />
        Annuler l&apos;AG
      </button>

      <Modal isOpen={isOpen} onClose={() => setIsOpen(false)} title="Annuler l'assemblée générale" size="sm">
        <div className="space-y-4">
          <div className="flex items-start gap-3 p-3 bg-amber-50 rounded-lg border border-amber-100">
            <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" />
            <p className="text-sm text-amber-700">
              L&apos;AG sera conservée avec le statut <strong>« Annulée »</strong> mais ne pourra plus être modifiée.
              Si la convocation a été envoyée, les copropriétaires recevront un avis d&apos;annulation par e-mail.
            </p>
          </div>
          <p className="text-sm text-gray-600">Confirmer l&apos;annulation de cette assemblée générale ?</p>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex gap-3 pt-1">
            <Button variant="danger" loading={loading} onClick={handleAnnuler}>
              <XCircle size={14} /> Annuler l&apos;AG
            </Button>
            <Button variant="secondary" onClick={() => setIsOpen(false)}>Retour</Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

// ---- Date du recommandé (fait courir le délai de 21 jours) ----
export function AGRecommande({ agId, date, dateAg }: { agId: string; date: string | null; dateAg: string }) {
  const router = useRouter();
  const [value, setValue] = useState(date ?? '');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');

  const save = async () => {
    setLoading(true);
    setMessage('');
    const res = await fetch(`/api/ag/${agId}/recommande`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: value || null }),
    });
    const payload = await res.json().catch(() => ({}));
    setMessage(payload.message ?? (res.ok ? 'Date enregistrée.' : 'Enregistrement impossible.'));
    if (res.ok) router.refresh();
    setLoading(false);
  };

  return (
    <div className="w-full space-y-1">
      <label className="block text-xs font-medium text-gray-600" htmlFor={`recommande-${agId}`}>
        1re présentation du recommandé
      </label>
      <div className="flex items-center gap-2">
        <input
          id={`recommande-${agId}`}
          type="date"
          value={value}
          max={getParisDateInputValue(new Date().toISOString())}
          onChange={(e) => setValue(e.target.value)}
          className="rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <Button variant="secondary" size="sm" loading={loading} onClick={save} disabled={value === (date ?? '')}>
          Enregistrer
        </Button>
      </div>
      {message && <p className="text-xs text-amber-700 max-w-xs">{message}</p>}
      {date && !message && (
        <p className="text-xs text-gray-400">
          {Math.max(joursFrancsAvantAg(getParisDateInputValue(dateAg), date), 0)} jour(s) franc(s) avant l&apos;assemblée
        </p>
      )}
    </div>
  );
}

// ---- Panneau de suivi e-mail (convocation + PV) ----
function StatusBadge({ statut }: { statut: AgEmailStatut | undefined }) {
  if (statut === 'ouvert') return (
    <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-semibold text-green-700">
      <span className="w-1.5 h-1.5 rounded-full bg-green-500" />Ouvert
    </span>
  );
  if (statut === 'erreur') return (
    <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-semibold text-red-600">
      <span className="w-1.5 h-1.5 rounded-full bg-red-400" />Échec
    </span>
  );
  if (statut === 'envoyé') return (
    <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-semibold text-blue-600">
      <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />Envoyé
    </span>
  );
  return (
    <span className="shrink-0 text-[10px] text-gray-300">—</span>
  );
}

function EmailStatusPanel({ recipients, statusMap }: {
  recipients: AgRecipient[];
  statusMap: Record<string, AgEmailStatut> | null;
}) {
  const counts = { ouvert: 0, envoyé: 0, erreur: 0 };
  for (const r of recipients) {
    const s = statusMap?.[r.email.toLowerCase()];
    if (s === 'ouvert') counts.ouvert++;
    else if (s === 'envoyé') counts.envoyé++;
    else if (s === 'erreur') counts.erreur++;
  }
  return (
    <div>
      {/* Compteurs résumé */}
      <div className="flex items-center gap-x-3 gap-y-1 flex-wrap px-3.5 py-2 border-b border-gray-100">
        <span className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mr-1">Suivi e-mail</span>
        {counts.ouvert > 0 && (
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-green-700">
            <span className="w-1.5 h-1.5 rounded-full bg-green-500" />{counts.ouvert} ouvert{counts.ouvert > 1 ? 's' : ''}
          </span>
        )}
        {counts.envoyé > 0 && (
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-blue-600">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />{counts.envoyé} envoyé{counts.envoyé > 1 ? 's' : ''}
          </span>
        )}
        {counts.erreur > 0 && (
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-red-600">
            <span className="w-1.5 h-1.5 rounded-full bg-red-400" />{counts.erreur} échec{counts.erreur > 1 ? 's' : ''}
          </span>
        )}
      </div>
      {/* Lignes */}
      <ul className="divide-y divide-gray-50 max-h-48 overflow-y-auto">
        {recipients.map((r) => {
          const statut = statusMap?.[r.email.toLowerCase()];
          const ini = `${r.prenom[0] ?? ''}${r.nom[0] ?? ''}`.toUpperCase();
          return (
            <li key={r.id} className={`flex items-center gap-2.5 px-3.5 py-1.5${statut === 'erreur' ? ' bg-red-50/50' : ''}`}>
              <span className="shrink-0 w-5 h-5 rounded-full bg-gray-100 text-gray-500 text-[9px] font-bold flex items-center justify-center select-none">{ini}</span>
              <span className="flex-1 text-xs text-gray-700 min-w-0 truncate">{r.prenom} {r.nom}</span>
              <StatusBadge statut={statut} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---- Envoi de la convocation par e-mail (statut 'planifiee') ----
export function AGEnvoyerConvocation({
  agId,
  coproprieteId,
  convocationEnvoyeeLe,
  emailStatusByEmail,
  recipients,
}: {
  agId: string;
  coproprieteId: string;
  convocationEnvoyeeLe?: string | null;
  emailStatusByEmail?: Record<string, AgEmailStatut> | null;
  recipients?: AgRecipient[];
}) {
  const supabase = createClient();
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sentDate, setSentDate] = useState<string | null>(convocationEnvoyeeLe ?? null);
  const [error, setError] = useState('');
  const [emailCount, setEmailCount] = useState<number | null>(null);
  const [sendSummary, setSendSummary] = useState<EmailSendSummary | null>(null);
  const [localEmailStatus, setLocalEmailStatus] = useState<Record<string, AgEmailStatut> | null>(emailStatusByEmail ?? null);
  const [delaiCourt, setDelaiCourt] = useState('');

  useEffect(() => {
    if (!isOpen || emailCount !== null) return;
    supabase
      .from('coproprietaires')
      .select('id', { count: 'exact', head: true })
      .eq('copropriete_id', coproprieteId)
      .not('email', 'is', null)
      .then(({ count }) => setEmailCount(count ?? 0));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const fmtDate = (iso: string) => formatDateTime(iso);

  const handleEnvoyer = async () => {
    setLoading(true);
    setError('');
    setSendSummary(null);
    try {
      const res = await fetch(`/api/ag/${agId}/envoyer-convocation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmerDelaiCourt: Boolean(delaiCourt) }),
      });
      const json = await res.json().catch(() => ({}));
      if (json.delaiCourt) {
        setDelaiCourt(json.message);
        return;
      }
      const sent = Number(json.sent ?? 0);
      const failed = Number(json.failed ?? 0);
      const details = Array.isArray(json.errors) ? json.errors.filter((item: unknown): item is string => typeof item === 'string') : [];

      if (!res.ok) {
        const message = json.message ?? "Erreur lors de l'envoi.";
        setSendSummary({ level: 'error', message, details });
      } else {
        setDelaiCourt('');
        if (sent > 0) {
          setSentDate(new Date().toISOString());
          router.refresh();
          // Optimistic status — preserve 'ouvert', set others to 'envoyé'
          const optimistic: Record<string, AgEmailStatut> = { ...localEmailStatus };
          for (const r of recipients ?? []) {
            const em = r.email.toLowerCase();
            if (optimistic[em] !== 'ouvert') optimistic[em] = 'envoyé';
          }
          setLocalEmailStatus(optimistic);
        }

        // La fenêtre reste ouverte : le message liste les personnes à joindre autrement.
        setSendSummary({
          level: failed > 0 ? 'warning' : 'success',
          message: json.message ?? `${sent} convocation(s) envoyée(s).`,
          details,
        });
      }
    } catch (e) {
      setError('Erreur : ' + (e instanceof Error ? e.message : 'inconnue'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <div className="w-full rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden">
        {/* Bandeau "Convocation envoyée le..." */}
        {sentDate && (
          <div className="flex items-center gap-2 px-3.5 py-2 bg-green-50 border-b border-green-100">
            <CheckCircle size={13} className="text-green-600 shrink-0" />
            <span className="text-xs text-green-700 font-medium">Envoyée le {fmtDate(sentDate)}</span>
          </div>
        )}
        {/* Bouton d'action */}
        <div className="flex items-center gap-2 px-3 py-2.5">
          <Button variant={sentDate ? 'secondary' : 'primary'} size="sm" onClick={() => setIsOpen(true)}>
            <Mail size={13} /> {sentDate ? 'Renvoyer la convocation' : 'Envoyer la convocation'}
          </Button>
        </div>
        {/* Suivi e-mail par destinataire */}
        {sentDate && recipients && recipients.length > 0 && (
          <div className="border-t border-gray-100">
            <EmailStatusPanel recipients={recipients} statusMap={localEmailStatus} />
          </div>
        )}
      </div>

      <Modal isOpen={isOpen} onClose={() => { setIsOpen(false); setDelaiCourt(''); }} title="Envoyer la convocation par e-mail" size="sm">
        <div className="space-y-4">
          {sentDate && (
            <div className="flex items-start gap-3 p-3 bg-amber-50 rounded-lg border border-amber-100">
              <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
              <p className="text-sm text-amber-700">
                La convocation a déjà été envoyée le <strong>{fmtDate(sentDate)}</strong>.
                Souhaitez-vous la renvoyer ?
              </p>
            </div>
          )}
          {emailCount !== null && (
            <div className="flex items-center gap-3 p-3 bg-blue-50 rounded-lg border border-blue-100">
              <Mail size={18} className="text-blue-600 shrink-0" />
              <p className="text-sm text-blue-700">
                {emailCount === 0
                  ? 'Aucun copropriétaire avec une adresse e-mail renseignée.'
                  : <>La convocation sera envoyée à <strong>{emailCount} copropriétaire{emailCount > 1 ? 's' : ''}</strong> ayant une adresse e-mail.</>}
              </p>
            </div>
          )}
          <p className="text-sm text-gray-600">
            La convocation est jointe en PDF avec l&apos;ordre du jour et le formulaire de vote par correspondance,
            puis archivée dans vos <strong>Documents</strong>.
          </p>
          <p className="text-sm text-amber-800">
            L&apos;e-mail simple ne suffit pas juridiquement : notifiez aussi la convocation par lettre recommandée.
          </p>
          <p className="text-sm text-amber-800">
            Les pièces justificatives (comptes, budget, devis, contrat de syndic) ne sont <strong>pas jointes</strong> : ajoutez-les à votre envoi recommandé.
          </p>
          {delaiCourt && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{delaiCourt}</div>
          )}
          {sendSummary && (
            <div className={`rounded-lg border px-3 py-2 text-sm ${
              sendSummary.level === 'success'
                ? 'border-green-200 bg-green-50 text-green-700'
                : sendSummary.level === 'warning'
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-red-200 bg-red-50 text-red-700'
            }`}>
              <p>{sendSummary.message}</p>
              {sendSummary.details.length > 0 && (
                <ul className="mt-1 list-disc pl-5 text-xs">
                  {sendSummary.details.slice(0, 3).map((detail) => (
                    <li key={detail}>{detail}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {sentDate && recipients && recipients.length > 0 && (
            <EmailStatusPanel recipients={recipients} statusMap={localEmailStatus} />
          )}
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex gap-3 pt-1">
            <Button loading={loading} onClick={handleEnvoyer} disabled={emailCount === 0}>
              <Send size={14} /> {delaiCourt ? 'Envoyer malgré le délai' : sentDate ? 'Renvoyer' : 'Envoyer'}
            </Button>
            <Button variant="secondary" onClick={() => { setIsOpen(false); setDelaiCourt(''); }}>Fermer</Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

// ---- Envoi du PV par e-mail (statut 'terminee') ----
export function AGEnvoyerPV({ agId, coproprieteId, pvEnvoyeLe, emailStatusByEmail, recipients, exportSlot }: {
  agId: string;
  coproprieteId: string;
  pvEnvoyeLe?: string | null;
  emailStatusByEmail?: Record<string, AgEmailStatut> | null;
  recipients?: AgRecipient[];
  exportSlot?: ReactNode;
}) {
  const supabase = createClient();
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sentDate, setSentDate] = useState<string | null>(pvEnvoyeLe ?? null);
  const [error, setError] = useState('');
  const [emailCount, setEmailCount] = useState<number | null>(null);
  const [sendSummary, setSendSummary] = useState<EmailSendSummary | null>(null);
  const [localEmailStatus, setLocalEmailStatus] = useState<Record<string, AgEmailStatut> | null>(emailStatusByEmail ?? null);

  useEffect(() => {
    if (!isOpen || emailCount !== null) return;
    supabase
      .from('coproprietaires')
      .select('id', { count: 'exact', head: true })
      .eq('copropriete_id', coproprieteId)
      .not('email', 'is', null)
      .then(({ count }) => setEmailCount(count ?? 0));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const fmtDate = (iso: string) => formatDateTime(iso);

  const handleEnvoyer = async () => {
    setLoading(true);
    setError('');
    setSendSummary(null);
    try {
      const res = await fetch(`/api/ag/${agId}/envoyer-pv`, { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      const sent = Number(json.sent ?? 0);
      const failed = Number(json.failed ?? 0);
      const details = Array.isArray(json.errors) ? json.errors.filter((item: unknown): item is string => typeof item === 'string') : [];

      if (!res.ok) {
        const message = json.message ?? "Erreur lors de l'envoi.";
        setError(message);
        setSendSummary({ level: 'error', message, details });
      } else {
        if (sent > 0) {
          setSentDate(new Date().toISOString());
          // Optimistic status — preserve 'ouvert', set others to 'envoyé'
          const optimistic: Record<string, AgEmailStatut> = { ...localEmailStatus };
          for (const r of recipients ?? []) {
            const em = r.email.toLowerCase();
            if (optimistic[em] !== 'ouvert') optimistic[em] = 'envoyé';
          }
          setLocalEmailStatus(optimistic);
        }

        setSendSummary({
          level: failed > 0 ? 'warning' : 'success',
          message: json.message ?? `${sent} PV envoyé(s).`,
          details,
        });
      }
    } catch {
      const message = 'Erreur réseau.';
      setError(message);
      setSendSummary({ level: 'error', message, details: [] });
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <div className="w-full rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden">
        {/* Bandeau "PV envoyé le..." */}
        {sentDate && (
          <div className="flex items-center gap-2 px-3.5 py-2 bg-green-50 border-b border-green-100">
            <CheckCircle size={13} className="text-green-600 shrink-0" />
            <span className="text-xs text-green-700 font-medium">PV envoyé le {fmtDate(sentDate)}</span>
          </div>
        )}
        {/* Boutons d'action */}
        <div className="flex items-center gap-2 px-3 py-2.5 flex-wrap">
          <Button variant="secondary" size="sm" onClick={() => setIsOpen(true)}>
            <Mail size={13} /> {sentDate ? 'Renvoyer le PV' : 'Envoyer le PV par e-mail'}
          </Button>
          {exportSlot}
        </div>
        {/* Suivi e-mail par destinataire */}
        {recipients && recipients.length > 0 && (
          <div className="border-t border-gray-100">
            <EmailStatusPanel recipients={recipients} statusMap={localEmailStatus} />
          </div>
        )}
      </div>

      <Modal isOpen={isOpen} onClose={() => setIsOpen(false)} title="Envoyer le procès-verbal par e-mail" size="sm">
        <div className="space-y-4">
          {sentDate && (
            <div className="flex items-start gap-3 p-3 bg-amber-50 rounded-lg border border-amber-100">
              <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
              <p className="text-sm text-amber-700">
                Le PV a déjà été envoyé le <strong>{fmtDate(sentDate)}</strong>.
                Souhaitez-vous le renvoyer ?
              </p>
            </div>
          )}
          {emailCount !== null && (
            <div className="flex items-center gap-3 p-3 bg-blue-50 rounded-lg border border-blue-100">
              <Mail size={18} className="text-blue-600 shrink-0" />
              <p className="text-sm text-blue-700">
                {emailCount === 0
                  ? 'Aucun copropriétaire avec une adresse e-mail renseignée.'
                  : <>Le PV sera envoyé à <strong>{emailCount} copropriétaire{emailCount > 1 ? 's' : ''}</strong> ayant une adresse e-mail.</>}
              </p>
            </div>
          )}
          <p className="text-sm text-gray-600">
            Le procès-verbal est joint en PDF. L&apos;e-mail ne fait pas courir le délai de contestation :
            notifiez-le par lettre recommandée aux opposants et aux absents.
          </p>
          {sendSummary && (
            <div className={`rounded-lg border px-3 py-2 text-sm ${
              sendSummary.level === 'success'
                ? 'border-green-200 bg-green-50 text-green-700'
                : sendSummary.level === 'warning'
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-red-200 bg-red-50 text-red-700'
            }`}>
              <p>{sendSummary.message}</p>
              {sendSummary.details.length > 0 && (
                <ul className="mt-1 list-disc pl-5 text-xs">
                  {sendSummary.details.slice(0, 3).map((detail) => (
                    <li key={detail}>{detail}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {sentDate && recipients && recipients.length > 0 && (
            <EmailStatusPanel recipients={recipients} statusMap={localEmailStatus} />
          )}
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex gap-3 pt-1">
            <Button loading={loading} onClick={handleEnvoyer} disabled={emailCount === 0}>
              <Send size={14} /> {sentDate ? 'Renvoyer' : 'Envoyer'}
            </Button>
            <Button variant="secondary" onClick={() => setIsOpen(false)}>Annuler</Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

interface AGStatusActionsProps {
  agId: string;
  coproprieteId: string;
  currentStatut: string;
  toutesResolutionsVotees: boolean;
  convocationEnvoyeeLe?: string | null;
}

export default function AGStatusActions({
  agId,
  coproprieteId,
  currentStatut,
  toutesResolutionsVotees,
  convocationEnvoyeeLe,
}: AGStatusActionsProps) {
  const router = useRouter();
  const supabase = createClient();
  const [loading, setLoading] = useState(false);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [error, setError] = useState('');

  const handleValiderPlanification = async () => {
    setLoading(true);
    setError('');
    const { error: dbError } = await supabase.from('assemblees_generales').update({ statut: 'planifiee' }).eq('id', agId);
    if (dbError) {
      setError('La planification a échoué. Vérifiez votre abonnement puis réessayez.');
      setLoading(false);
      return;
    }
    void logCurrentUserEvent({
      eventType: 'ag_status_changed',
      label: 'Statut AG modifié : creation → planifiee',
      coproprieteId: coproprieteId,
      metadata: { agId, coproId: coproprieteId, oldStatus: 'creation', newStatus: 'planifiee' },
    }).catch(() => undefined);
    setIsConfirmOpen(false);
    router.refresh();
    setLoading(false);
  };

  const handleCloturer = async () => {
    setLoading(true);
    setError('');
    const res = await fetch(`/api/ag/${agId}/terminer`, { method: 'POST' });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(payload.message ?? 'La clôture a échoué.');
      setLoading(false);
      return;
    }
    setIsConfirmOpen(false);
    router.refresh();
    setLoading(false);
  };

  if (currentStatut === 'creation') {
    return (
      <>
        <Button variant="primary" size="sm" loading={loading} onClick={() => setIsConfirmOpen(true)}>
          <CalendarCheck size={14} /> Finaliser et planifier l&apos;AG
        </Button>
        <Modal isOpen={isConfirmOpen} onClose={() => setIsConfirmOpen(false)} title="Finaliser et planifier l'AG" size="sm">
          <div className="space-y-4">
            <p className="text-sm text-gray-600">
              Le brouillon passera au statut <strong>« Planifiée »</strong>. Vous pourrez ensuite envoyer les convocations par e-mail et préparer le jour J.
            </p>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="flex gap-3 pt-1">
              <Button variant="primary" loading={loading} onClick={handleValiderPlanification}>
                <CalendarCheck size={14} /> Confirmer et planifier
              </Button>
              <Button variant="secondary" onClick={() => setIsConfirmOpen(false)}>Annuler</Button>
            </div>
          </div>
        </Modal>
      </>
    );
  }

  if (currentStatut === 'planifiee') {
    return (
      <LancerAGModal
        agId={agId}
        coproprieteId={coproprieteId}
        mode="launch"
        convocationEnvoyeeLe={convocationEnvoyeeLe ?? null}
      />
    );
  }

  if (currentStatut === 'en_cours') {
    return (
      <>
        <Button variant="success" size="sm" loading={loading} onClick={() => setIsConfirmOpen(true)} disabled={!toutesResolutionsVotees} title={!toutesResolutionsVotees ? 'Toutes les résolutions doivent être votées avant de clôturer' : undefined}>
          <CheckCircle size={14} /> Clôturer l&apos;AG
        </Button>
        <Modal isOpen={isConfirmOpen} onClose={() => setIsConfirmOpen(false)} title="Clôturer l'assemblée générale" size="sm">
          <div className="space-y-4">
            {!toutesResolutionsVotees && (
              <div className="flex items-start gap-3 p-3 bg-red-50 rounded-lg border border-red-100">
                <AlertTriangle size={18} className="text-red-600 shrink-0 mt-0.5" />
                <p className="text-sm text-red-700">
                  Certaines résolutions sont encore <strong>en attente de vote</strong>. Veuillez les traiter avant de clôturer l&apos;assemblée.
                </p>
              </div>
            )}
            <p className="text-sm text-gray-600">Confirmer la clôture de l&apos;assemblée ? Les votes et la feuille de présence seront figés. Cette action est irréversible.</p>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="flex gap-3 pt-1">
              <Button variant="success" loading={loading} onClick={handleCloturer} disabled={!toutesResolutionsVotees}>
                <CheckCircle size={14} /> Clôturer définitivement
              </Button>
              <Button variant="secondary" onClick={() => setIsConfirmOpen(false)}>Annuler</Button>
            </div>
          </div>
        </Modal>
      </>
    );
  }

  return null;
}
