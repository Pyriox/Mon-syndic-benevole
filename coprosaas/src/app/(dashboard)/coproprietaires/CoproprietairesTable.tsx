'use client';

import { useState } from 'react';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { createClient } from '@/lib/supabase/lazy-client';
import Badge from '@/components/ui/Badge';
import Card from '@/components/ui/Card';
import { CoproprietaireEdit, CoproprietaireDelete, CoproprietaireInvite, type CoproprietaireListItem } from './CoproprietaireActions';
import CoproprietaireBalanceHistory, { type BalanceEventRow } from './CoproprietaireBalanceHistory';
import { libelleSolde } from '@/lib/balance';
import { GripVertical, Mail, Phone, UserCheck } from 'lucide-react';
import TermTooltip from '@/components/ui/TermTooltip';
import { toast } from 'sonner';

const NO_LOTS: LotForSelect[] = [];

function formatPhone(phone: string | null | undefined): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  return digits.replace(/(\d{2})(?=\d)/g, '$1\u00a0').trim();
}

function Avatar({ name, highlighted = false }: { name: string; highlighted?: boolean }) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const initials = parts.length >= 2
    ? parts[0][0].toUpperCase() + parts[parts.length - 1][0].toUpperCase()
    : name.slice(0, 2).toUpperCase();
  return (
    <span className={`inline-flex items-center justify-center w-9 h-9 rounded-full text-sm font-bold shrink-0 ${
      highlighted ? 'bg-blue-600 text-white' : 'bg-blue-100 text-blue-700'
    }`}>
      {initials || '?'}
    </span>
  );
}

interface CoproRow {
  id: string;
  nom: string | null;
  prenom: string | null;
  raison_sociale: string | null;
  email?: string | null;      // masqué en mode lecture seule
  telephone?: string | null;  // masqué en mode lecture seule
  adresse: string | null;
  code_postal: string | null;
  ville: string | null;
  solde?: number;             // masqué en mode lecture seule
  user_id: string | null;
}

interface LotEntry {
  id: string;
  numero: string;
  type: string;
  tantiemes: number;
}

interface LotForSelect {
  id: string;
  numero: string;
  coproprietaire_id: string | null;
  type?: string;
  tantiemes?: number;
}

interface CoproprietairesTableProps {
  initialCoproprietaires: CoproRow[];
  lotsByOwner: Record<string, LotEntry[]>;
  lotsForSelect?: LotForSelect[];
  totalTantiemes: number;
  readOnly?: boolean;
  coproprieteId?: string;
  currentUserId?: string;
  balanceEventsByCoproprietaire?: Record<string, BalanceEventRow[]>;
  invitedEmails?: Set<string>;
}

// ── Helpers partagés ──────────────────────────────────────────────────────────

function computeDisplayName(cp: CoproRow): string {
  return cp.raison_sociale
    ? cp.raison_sociale
    : `${cp.prenom ?? ''} ${cp.nom ?? ''}`.trim();
}

function computeTantiemes(ownedLots: LotEntry[], totalTantiemes: number) {
  const cpTantiemes = ownedLots.reduce((sum, l) => sum + (l.tantiemes ?? 0), 0);
  const cpPercent = (totalTantiemes > 0 ? (cpTantiemes / totalTantiemes) * 100 : 0).toFixed(2);
  return { cpTantiemes, cpPercent };
}

// Bloc identité : avatar + nom + badges Inscrit/Vous + bouton invitation optionnel
function IdentityBlock({
  cp,
  currentUserId,
  inviteButton,
  invitedEmails,
}: {
  cp: CoproRow;
  currentUserId?: string;
  inviteButton?: React.ReactNode;
  invitedEmails?: Set<string>;
}) {
  const displayName = computeDisplayName(cp);
  const isCurrentUser = cp.user_id !== null && cp.user_id === currentUserId;
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <Avatar name={displayName || '?'} highlighted={isCurrentUser} />
      <div className="min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="font-medium text-gray-900 leading-tight break-words">
            {displayName || <span className="text-gray-400 italic">Sans nom</span>}
          </p>
          {cp.user_id ? (
            <span
              title="Compte actif"
              className="inline-flex items-center gap-1 bg-green-100 text-green-700 text-xs px-1.5 py-0.5 rounded-full font-medium shrink-0"
            >
              <UserCheck size={11} />Inscrit
            </span>
          ) : (
            <>
              {invitedEmails?.has((cp.email ?? '').toLowerCase()) && (
                <span
                  title="Invitation envoyée"
                  className="inline-flex items-center gap-1 bg-amber-50 text-amber-700 border border-amber-200 text-xs px-1.5 py-0.5 rounded-full font-medium shrink-0"
                >
                  <Mail size={11} />Invité
                </span>
              )}
              {inviteButton ?? null}
            </>
          )}
        </div>
        {cp.raison_sociale && (
          <p className="text-xs text-gray-400 mt-0.5">
            {(cp.prenom || cp.nom) ? `${cp.prenom ?? ''} ${cp.nom ?? ''}`.trim() : 'Personne morale'}
          </p>
        )}
      </div>
    </div>
  );
}

// Bloc lots + barre de quote-part
function LotProgressBlock({
  ownedLots,
  cpTantiemes,
  cpPercent,
  showLabel = false,
}: {
  ownedLots: LotEntry[];
  cpTantiemes: number;
  cpPercent: string;
  showLabel?: boolean;
}) {
  if (ownedLots.length === 0) {
    return <p className="text-xs text-gray-400 italic">Aucun lot assigné</p>;
  }
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-1.5">
        {ownedLots.map((lot) => (
          <span key={lot.id} className="inline-flex items-center gap-1 bg-blue-50 text-blue-700 text-xs px-2 py-0.5 rounded-full">
            {lot.numero}<span className="text-blue-400">· {lot.tantiemes} t.</span>
          </span>
        ))}
      </div>
      {showLabel ? (
        <div className="space-y-0.5">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>{cpTantiemes} tantièmes</span>
            <span className="font-medium text-gray-700">{cpPercent}%</span>
          </div>
          <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
            <div className="bg-blue-400 h-full rounded-full" style={{ width: `${cpPercent}%` }} />
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <div className="flex-1 h-1.5 bg-gray-100 rounded-full overflow-hidden">
            <div className="bg-blue-400 h-full rounded-full" style={{ width: `${cpPercent}%` }} />
          </div>
          <span className="text-xs font-medium text-gray-600 w-10 text-right">{cpPercent}%</span>
        </div>
      )}
    </div>
  );
}

// Bloc contact : email + téléphone
function ContactBlock({ email, telephone }: { email?: string | null; telephone?: string | null }) {
  return (
    <div className="space-y-0.5">
      {email && (
        <a
          href={`mailto:${email}`}
          className="flex min-h-8 items-center gap-1.5 text-sm text-gray-600 hover:text-blue-600 transition-colors"
        >
          <Mail size={13} className="shrink-0" />
          <span className="break-all">{email}</span>
        </a>
      )}
      {telephone && (
        <a
          href={`tel:${telephone}`}
          className="flex min-h-8 items-center gap-1.5 text-sm text-gray-500 hover:text-blue-600 transition-colors whitespace-nowrap"
        >
          <Phone size={13} className="shrink-0" />
          {formatPhone(telephone)}
        </a>
      )}
    </div>
  );
}

// ── Carte mobile lecture seule (copropriétaire) ────────────────────────────
function ReadOnlyMobileCoproCard({
  cp,
  ownedLots,
  totalTantiemes,
  currentUserId,
}: {
  cp: CoproRow;
  ownedLots: LotEntry[];
  totalTantiemes: number;
  currentUserId?: string;
}) {
  const { cpTantiemes, cpPercent } = computeTantiemes(ownedLots, totalTantiemes);
  return (
    <Card
      padding="sm"
      className={`space-y-3 ${cp.user_id === currentUserId ? 'ring-2 ring-blue-400' : ''}`}
      style={cp.user_id === currentUserId ? { backgroundColor: '#dbeafe' } : undefined}
    >
      <IdentityBlock cp={cp} currentUserId={currentUserId} />
      <LotProgressBlock ownedLots={ownedLots} cpTantiemes={cpTantiemes} cpPercent={cpPercent} showLabel />
    </Card>
  );
}

// ── Ligne lecture seule (copropriétaire, desktop) ──────────────────────────
function ReadOnlyCoproRow({
  cp,
  ownedLots,
  totalTantiemes,
  currentUserId,
}: {
  cp: CoproRow;
  ownedLots: LotEntry[];
  totalTantiemes: number;
  currentUserId?: string;
}) {
  const { cpTantiemes, cpPercent } = computeTantiemes(ownedLots, totalTantiemes);
  return (
    <tr className={`border-b border-gray-100 last:border-0 transition-colors ${cp.user_id === currentUserId ? 'bg-blue-50 hover:bg-blue-100' : 'hover:bg-gray-50'}`}>
      <td className="py-2.5 px-5">
        <IdentityBlock cp={cp} currentUserId={currentUserId} />
      </td>
      <td className="py-2.5 px-5">
        <LotProgressBlock ownedLots={ownedLots} cpTantiemes={cpTantiemes} cpPercent={cpPercent} />
      </td>
      <td className="py-2.5 px-5">
        {/* Adresse masquée — donnée personnelle non visible par les copropriétaires */}
      </td>
    </tr>
  );
}

// ── Carte mobile syndic ────────────────────────────────────────────────────
function MobileCoproCard({
  cp,
  ownedLots,
  lotsForSelect,
  totalTantiemes,
  currentUserId,
  coproprieteId,
  onSaveCoproprietaire,
  onDeleteCoproprietaire,
  initialEvents,
  invitedEmails,
}: {
  cp: CoproRow;
  ownedLots: LotEntry[];
  lotsForSelect: LotForSelect[];
  totalTantiemes: number;
  currentUserId?: string;
  coproprieteId?: string;
  onSaveCoproprietaire: (coproprietaire: CoproprietaireListItem, selectedLotIds: string[]) => void;
  onDeleteCoproprietaire: (id: string, freedLotIds: string[]) => void;
  initialEvents?: BalanceEventRow[];
  invitedEmails?: Set<string>;
}) {
  const { cpTantiemes, cpPercent } = computeTantiemes(ownedLots, totalTantiemes);
  const displayName = computeDisplayName(cp);

  return (
    <Card
      padding="sm"
      className={`space-y-3 ${cp.user_id === currentUserId ? 'ring-2 ring-blue-400' : ''}`}
      style={cp.user_id === currentUserId ? { backgroundColor: '#dbeafe' } : undefined}
    >
      {/* Identité + actions */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <IdentityBlock
          cp={cp}
          currentUserId={currentUserId}
          inviteButton={<CoproprietaireInvite coproprietaireId={cp.id} displayName={displayName} resend={invitedEmails?.has((cp.email ?? '').toLowerCase())} />}
          invitedEmails={invitedEmails}
        />
        <div className="flex items-center gap-1 shrink-0 ml-auto">
          <CoproprietaireBalanceHistory
            coproprietaireId={cp.id}
            displayName={displayName}
            currentBalance={cp.solde ?? 0}
            initialEvents={initialEvents}
          />
          <CoproprietaireEdit
            coproprietaire={{ ...cp, email: cp.email ?? '', telephone: cp.telephone ?? null, solde: cp.solde ?? 0 }}
            lots={lotsForSelect}
            assignedLotIds={ownedLots.map((l) => l.id)}
            onSaved={onSaveCoproprietaire}
          />
          <CoproprietaireDelete
            id={cp.id}
            coproprieteId={coproprieteId}
            nom={displayName}
            solde={cp.solde ?? 0}
            assignedLotIds={ownedLots.map((l) => l.id)}
            onDeleted={onDeleteCoproprietaire}
          />
        </div>
      </div>

      <LotProgressBlock ownedLots={ownedLots} cpTantiemes={cpTantiemes} cpPercent={cpPercent} />

      {/* Contact + Solde */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <ContactBlock email={cp.email} telephone={cp.telephone} />
        </div>
        <div className="flex flex-col items-end gap-0.5 shrink-0 ml-auto">
          <Badge variant={(cp.solde ?? 0) > 0 ? 'danger' : (cp.solde ?? 0) < 0 ? 'success' : 'default'}>
            {libelleSolde(cp.solde)}
          </Badge>
          {(cp.solde ?? 0) !== 0 && initialEvents && initialEvents.length > 0 && (
            <span className="text-[10px] text-gray-400">
              {new Date(initialEvents[0].event_date + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}
            </span>
          )}
        </div>
      </div>
      </Card>
  );
}

// ── Ligne sortable syndic (desktop) ───────────────────────────────────────
function SortableCoproRow({
  cp,
  ownedLots,
  lotsForSelect,
  totalTantiemes,
  currentUserId,
  coproprieteId,
  onSaveCoproprietaire,
  onDeleteCoproprietaire,
  initialEvents,
  invitedEmails,
}: {
  cp: CoproRow;
  ownedLots: LotEntry[];
  lotsForSelect: LotForSelect[];
  totalTantiemes: number;
  currentUserId?: string;
  coproprieteId?: string;
  onSaveCoproprietaire: (coproprietaire: CoproprietaireListItem, selectedLotIds: string[]) => void;
  onDeleteCoproprietaire: (id: string, freedLotIds: string[]) => void;
  initialEvents?: BalanceEventRow[];
  invitedEmails?: Set<string>;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: cp.id,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
    position: isDragging ? ('relative' as const) : undefined,
    zIndex: isDragging ? 10 : undefined,
  };

  const { cpTantiemes, cpPercent } = computeTantiemes(ownedLots, totalTantiemes);
  const displayName = computeDisplayName(cp);

  return (
    <tr
      ref={setNodeRef}
      style={style}
      className={`border-b border-gray-100 last:border-0 ${
        isDragging ? 'bg-blue-50' : cp.user_id === currentUserId ? 'bg-blue-50 hover:bg-blue-100' : 'hover:bg-gray-50'
      }`}
    >
      {/* Poignée */}
      <td className="py-2.5 px-1">
        <button
          {...attributes}
          {...listeners}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg cursor-grab active:cursor-grabbing text-gray-400 hover:text-gray-700 focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none touch-none"
          aria-label={`Réordonner ${displayName}`}
        >
          <GripVertical size={16} />
        </button>
      </td>

      {/* Nom */}
      <td className="py-2.5 px-3">
        <IdentityBlock
          cp={cp}
          currentUserId={currentUserId}
          inviteButton={<CoproprietaireInvite coproprietaireId={cp.id} displayName={displayName} resend={invitedEmails?.has((cp.email ?? '').toLowerCase())} />}
          invitedEmails={invitedEmails}
        />
      </td>

      {/* Lots */}
      <td className="py-2.5 px-3 min-w-[130px]">
        <LotProgressBlock ownedLots={ownedLots} cpTantiemes={cpTantiemes} cpPercent={cpPercent} />
      </td>

      {/* Contact */}
      <td className="py-2.5 px-3">
        <ContactBlock email={cp.email} telephone={cp.telephone} />
      </td>

      {/* Solde */}
      <td className="py-2.5 px-3 text-right whitespace-nowrap">
        <div className="flex flex-col items-end gap-0.5">
          <Badge variant={(cp.solde ?? 0) > 0 ? 'danger' : (cp.solde ?? 0) < 0 ? 'success' : 'default'}>
            {libelleSolde(cp.solde)}
          </Badge>
          {(cp.solde ?? 0) !== 0 && initialEvents && initialEvents.length > 0 && (
            <span className="text-[10px] text-gray-400 tabular-nums">
              {new Date(initialEvents[0].event_date + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}
            </span>
          )}
        </div>
      </td>

      {/* Actions */}
      <td className="py-2.5 px-3">
        <div className="flex items-center justify-end gap-0.5">
          <CoproprietaireBalanceHistory
            coproprietaireId={cp.id}
            displayName={displayName}
            currentBalance={cp.solde ?? 0}
            initialEvents={initialEvents}
          />
          <CoproprietaireEdit
            coproprietaire={{ ...cp, email: cp.email ?? '', telephone: cp.telephone ?? null, solde: cp.solde ?? 0 }}
            lots={lotsForSelect}
            assignedLotIds={ownedLots.map((l) => l.id)}
            onSaved={onSaveCoproprietaire}
          />
          <CoproprietaireDelete
            id={cp.id}
            coproprieteId={coproprieteId}
            nom={displayName}
            solde={cp.solde ?? 0}
            assignedLotIds={ownedLots.map((l) => l.id)}
            onDeleted={onDeleteCoproprietaire}
          />
        </div>
      </td>
    </tr>
  );
}

// -------------------------------------------------------
// Tableau principal
// -------------------------------------------------------
export default function CoproprietairesTable({
  initialCoproprietaires,
  lotsByOwner,
  lotsForSelect = NO_LOTS,
  totalTantiemes,
  readOnly = false,
  currentUserId,
  coproprieteId,
  balanceEventsByCoproprietaire = {},
  invitedEmails,
}: CoproprietairesTableProps) {
  const [coproprietaires, setCoproprietaires] = useState<CoproRow[]>(initialCoproprietaires);
  const [lotsState, setLotsState] = useState<LotForSelect[]>(lotsForSelect);
  const [serverData, setServerData] = useState({ initialCoproprietaires, lotsForSelect });
  const supabase = createClient();

  // Nouvelles données du serveur (router.refresh) : elles remplacent l'état local
  if (serverData.initialCoproprietaires !== initialCoproprietaires || serverData.lotsForSelect !== lotsForSelect) {
    setServerData({ initialCoproprietaires, lotsForSelect });
    setCoproprietaires(initialCoproprietaires);
    setLotsState(lotsForSelect);
  }

  const lotsByOwnerState = lotsState.reduce<Record<string, LotEntry[]>>((acc, lot) => {
    if (!lot.coproprietaire_id) return acc;
    acc[lot.coproprietaire_id] = [
      ...(acc[lot.coproprietaire_id] ?? []),
      {
        id: lot.id,
        numero: lot.numero,
        type: lot.type ?? '',
        tantiemes: lot.tantiemes ?? 0,
      },
    ];
    return acc;
  }, {});

  const handleSavedCoproprietaire = (coproprietaire: CoproprietaireListItem, selectedLotIds: string[]) => {
    setCoproprietaires((prev) => {
      const exists = prev.some((current) => current.id === coproprietaire.id);
      if (!exists) return [coproprietaire, ...prev];
      return prev.map((current) => (current.id === coproprietaire.id ? { ...current, ...coproprietaire } : current));
    });
    setLotsState((prev) =>
      prev.map((lot) => {
        if (selectedLotIds.includes(lot.id)) {
          return { ...lot, coproprietaire_id: coproprietaire.id };
        }
        if (lot.coproprietaire_id === coproprietaire.id) {
          return { ...lot, coproprietaire_id: null };
        }
        return lot;
      })
    );
  };

  const handleDeletedCoproprietaire = (coproprietaireId: string, freedLotIds: string[]) => {
    setCoproprietaires((prev) => prev.filter((current) => current.id !== coproprietaireId));
    setLotsState((prev) =>
      prev.map((lot) => (freedLotIds.includes(lot.id) ? { ...lot, coproprietaire_id: null } : lot))
    );
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  );

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = coproprietaires.findIndex((c) => c.id === active.id);
    const newIndex = coproprietaires.findIndex((c) => c.id === over.id);
    const reordered = arrayMove(coproprietaires, oldIndex, newIndex);
    setCoproprietaires(reordered);

    const results = await Promise.all(
      reordered.map((cp, idx) =>
        supabase.from('coproprietaires').update({ position: idx + 1 } as never).eq('id', cp.id)
      )
    );
    if (results.some((result) => result.error)) {
      setCoproprietaires(coproprietaires);
      toast.error('Le nouvel ordre n’a pas été enregistré.');
    }
  };

  // ── Mode lecture seule (copropriétaire) ───────────────────────────────────
  if (readOnly) {
    return (
      <>
        {/* Cartes mobile et tablette */}
        <div className="lg:hidden grid gap-3 md:grid-cols-2 p-4">
          {coproprietaires.map((cp) => (
            <ReadOnlyMobileCoproCard
              key={cp.id}
              cp={cp}
              ownedLots={lotsByOwner[cp.id] ?? []}
              totalTantiemes={totalTantiemes}
              currentUserId={currentUserId}
            />
          ))}
        </div>
        {/* Tableau desktop */}
        <div className="hidden lg:block overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50">
                <th className="text-left py-3 px-5 font-medium text-gray-500">Copropriétaire</th>
                <th className="text-left py-3 px-5 font-medium text-gray-500">Lots &amp; quote-part</th>
              </tr>
            </thead>
            <tbody>
              {coproprietaires.map((cp) => (
                <ReadOnlyCoproRow
                  key={cp.id}
                  cp={cp}
                  ownedLots={lotsByOwner[cp.id] ?? []}
                  totalTantiemes={totalTantiemes}
                  currentUserId={currentUserId}
                />
              ))}
            </tbody>
          </table>
        </div>
      </>
    );
  }

  // ── Mode édition (syndic) ─────────────────────────────────────────────────
  return (
    <>
      {/* ── Vue cartes : mobile et tablette ── */}
      <div className="lg:hidden grid gap-3 md:grid-cols-2 p-4">
        {coproprietaires.map((cp) => (
          <MobileCoproCard
            key={cp.id}
            cp={cp}
            ownedLots={lotsByOwnerState[cp.id] ?? []}
            lotsForSelect={lotsState}
            totalTantiemes={totalTantiemes}
            currentUserId={currentUserId}
            coproprieteId={coproprieteId}
            onSaveCoproprietaire={handleSavedCoproprietaire}
            onDeleteCoproprietaire={handleDeletedCoproprietaire}
            initialEvents={balanceEventsByCoproprietaire[cp.id]}
            invitedEmails={invitedEmails}
          />
        ))}
      </div>

      {/* ── Vue tableau : lg+ uniquement ── */}
      <div className="hidden lg:block">
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext
        items={coproprietaires.map((c) => c.id)}
        strategy={verticalListSortingStrategy}
      >
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50">
                <th className="py-3 px-1 w-8"></th>
                <th className="text-left py-3 px-3 font-medium text-gray-500">Copropriétaire</th>
                <th className="text-left py-3 px-3 font-medium text-gray-500 min-w-[130px]">Lots &amp; <TermTooltip term="tantiemes">tantièmes</TermTooltip></th>
                <th className="text-left py-3 px-3 font-medium text-gray-500">Contact</th>
                <th className="text-right py-3 px-3 font-medium text-gray-500"><TermTooltip term="solde">Solde</TermTooltip></th>
                <th className="py-3 px-3"></th>
              </tr>
            </thead>
            <tbody>
              {coproprietaires.map((cp) => (
                <SortableCoproRow
                  key={cp.id}
                  cp={cp}
                  ownedLots={lotsByOwnerState[cp.id] ?? []}
                  lotsForSelect={lotsState}
                  totalTantiemes={totalTantiemes}
                  currentUserId={currentUserId}
                  coproprieteId={coproprieteId}
                  onSaveCoproprietaire={handleSavedCoproprietaire}
                  onDeleteCoproprietaire={handleDeletedCoproprietaire}
                  initialEvents={balanceEventsByCoproprietaire[cp.id]}
                  invitedEmails={invitedEmails}
                />
              ))}
            </tbody>
          </table>
        </div>
      </SortableContext>
    </DndContext>
      </div>
    </>
  );
}
