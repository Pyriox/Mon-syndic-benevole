// ============================================================
// Client Component : Liste triable de résolutions (drag-and-drop)
// ============================================================
'use client';

import { useState } from 'react';
import { createClient } from '@/lib/supabase/lazy-client';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, CheckCircle, XCircle, FileText } from 'lucide-react';
import Badge from '@/components/ui/Badge';
import { formatDate, formatRepartitionScope, LABELS_CATEGORIE, TYPES_RESOLUTION } from '@/lib/utils';
import { buildCoproStorageDownloadHref, extractStorageBasename } from '@/lib/storage-path';
import { ResolutionEdit, ResolutionDelete } from './ResolutionActions';
import VoteParCopro from './VoteParCopro';
import MajoriteTooltip from './MajoriteTooltip';
import { MAJORITE_LABELS, type ResultatVote } from '@/lib/ag-votes';

type AnyResolution = {
  id: string;
  numero: number;
  titre: string;
  description: string | null;
  majorite: string | null;
  statut: string;
  voix_pour: number;
  voix_contre: number;
  voix_abstention: number;
  type_resolution?: string | null;
  budget_postes?: {
    libelle: string;
    montant: number;
    categorie?: string | null;
    repartition_type?: 'generale' | 'groupe' | null;
    repartition_cible?: string | null;
  }[] | null;
  fonds_travaux_montant?: number | null;
  montant_travaux?: number | null;
  devis_url?: string | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  designation_resultats?: any[] | null;
  date_fin_mandat?: string | null;
  resultat?: ResultatVote | null;
};

interface ResolutionListProps {
  resolutions: AnyResolution[];
  agStatut: string;
  agId: string;
  canEdit: boolean;
  canVote: boolean;
  hasPresences: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  voteurs: any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  votesCopro: any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  coproprietaires: any[];
  tantiemesMap: Record<string, number>;
  totalTantiemes: number;
  specialChargesEnabled?: boolean;
  coproprieteId: string;
}

const badgeVariant = (statut: string): 'success' | 'danger' | 'warning' | 'default' => {
  const map: Record<string, 'success' | 'danger' | 'warning' | 'default'> = {
    approuvee: 'success', refusee: 'danger', reportee: 'warning', en_attente: 'default',
  };
  return map[statut] ?? 'default';
};

const labelStatut: Record<string, string> = {
  approuvee: 'Approuvée', refusee: 'Refusée', reportee: 'Reportée', en_attente: 'En attente',
};

/** Les postes d'un calendrier de financement portent les dates d'appel, sans montant. */
function DatesAppel({ postes }: { postes: { libelle: string }[] }) {
  return (
    <>
      <span className="font-semibold">Dates d&apos;appel de fonds : </span>
      {postes.map((p, i) => (
        <span key={i} className="inline-block mr-2">
          {formatDate(`${p.libelle.slice(0, 10)}T12:00:00Z`, { day: 'numeric', month: 'long', year: 'numeric' })}
        </span>
      ))}
    </>
  );
}

// ── Carte triable ────────────────────────────────────────────

function SortableCard({
  res,
  agId,
  agStatut,
  canEdit,
  canVote,
  hasPresences,
  voteurs,
  votesCopro,
  coproprietaires,
  tantiemesMap,
  totalTantiemes,
  specialChargesEnabled,
  coproprieteId,
  onResolutionUpdated,
  onResolutionDeleted,
}: {
  res: AnyResolution;
  onResolutionUpdated: (resolution: AnyResolution) => void;
  onResolutionDeleted: (resolutionId: string) => void;
} & Omit<ResolutionListProps, 'resolutions'>) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: res.id });

  const style = { transform: CSS.Transform.toString(transform), transition };

  const tr = res.type_resolution ?? null;
  const cfg = tr ? TYPES_RESOLUTION[tr] : null;
  const isPreLaunch = agStatut === 'creation' || agStatut === 'planifiee';

  const isFinancier = !!(cfg?.hasBudget || cfg?.hasFondsTravaux || tr === 'calendrier_financement');
  const isDesignation = !!cfg?.designation;
  const isTravaux = !!cfg?.hasTravaux;

  const cardColor = isTravaux
    ? 'border-orange-200 bg-orange-50'
    : isFinancier
    ? 'border-indigo-200 bg-indigo-50'
    : isDesignation
    ? 'border-amber-200 bg-amber-50'
    : 'border-slate-200 bg-slate-50';

  const numColor = isTravaux
    ? 'bg-orange-100 text-orange-600'
    : isFinancier
    ? 'bg-indigo-100 text-indigo-500'
    : isDesignation
    ? 'bg-amber-100 text-amber-600'
    : 'bg-slate-200 text-slate-500';

  const categorieBadge = isTravaux
    ? { label: 'Travaux', cls: 'text-orange-700 bg-orange-100' }
    : isFinancier
    ? { label: 'Financier', cls: 'text-indigo-600 bg-indigo-100' }
    : isDesignation
    ? { label: 'Désignation', cls: 'text-amber-700 bg-amber-100' }
    : null;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`rounded-xl border overflow-hidden transition-colors ${cardColor} ${isDragging ? 'opacity-50 shadow-lg' : ''}`}
    >
      <div className="flex items-start gap-2 px-3 py-3">
        {canEdit && (
          <button
            {...attributes}
            {...listeners}
            type="button"
            className="inline-flex h-9 w-8 items-center justify-center rounded-lg text-gray-500 hover:text-gray-700 cursor-grab active:cursor-grabbing shrink-0 touch-none"
            title="Déplacer"
            aria-label="Déplacer la résolution"
          >
            <GripVertical size={18} />
          </button>
        )}

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-0.5">
            <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded ${numColor}`}>#{res.numero}</span>
            {categorieBadge && (
              <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${categorieBadge.cls}`}>
                {categorieBadge.label}
              </span>
            )}
            <h4 className="font-semibold text-gray-800 text-sm leading-snug">{res.titre}</h4>
            {!isPreLaunch && (
              <Badge variant={badgeVariant(res.statut)}>{labelStatut[res.statut] ?? res.statut}</Badge>
            )}
            <MajoriteTooltip majorite={res.majorite ?? null} />
          </div>

          {res.description && (
            <p className="text-xs text-gray-500 leading-relaxed mt-0.5">{res.description}</p>
          )}

          {/* Aperçu des données structurées (pré-lancement) */}
          {isPreLaunch && (
            <div className="mt-2 space-y-1.5">
              {(res.budget_postes?.length ?? 0) > 0 && tr !== 'calendrier_financement' && (
                <div className="text-xs text-indigo-700 bg-white/70 rounded-lg px-3 py-1.5 border border-indigo-100">
                  <span className="font-semibold">Budget estimatif : </span>
                  {new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(
                    (res.budget_postes ?? []).reduce((s, p) => s + p.montant, 0)
                  )}
                  <span className="text-indigo-400 ml-1">
                    ({res.budget_postes!.length} poste{res.budget_postes!.length > 1 ? 's' : ''})
                  </span>
                </div>
              )}
              {res.fonds_travaux_montant != null && (
                <div className="text-xs text-amber-700 bg-white/70 rounded-lg px-3 py-1.5 border border-amber-100">
                  <span className="font-semibold">Cotisation fonds de travaux : </span>
                  {new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(res.fonds_travaux_montant)}
                </div>
              )}
              {res.montant_travaux != null && (
                <div className="text-xs text-orange-700 bg-white/70 rounded-lg px-3 py-1.5 border border-orange-100">
                  <span className="font-semibold">Montant des travaux : </span>
                  {new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(res.montant_travaux)}
                </div>
              )}
              {res.devis_url && (
                <a href={buildCoproStorageDownloadHref(coproprieteId, res.devis_url)} target="_blank" rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs text-orange-600 hover:text-orange-800 bg-white/70 rounded-lg px-3 py-1.5 border border-orange-100 transition-colors">
                  <FileText size={12} /> {extractStorageBasename(res.devis_url)}
                </a>
              )}
              {tr === 'calendrier_financement' && (res.budget_postes?.length ?? 0) > 0 && (
                <div className="text-xs text-green-700 bg-white/70 rounded-lg px-3 py-1.5 border border-green-100">
                  <DatesAppel postes={res.budget_postes!} />
                </div>
              )}
            </div>
          )}

          {/* Zone de vote */}
          {isTravaux && !isPreLaunch && (res.montant_travaux != null || res.devis_url) && (
            <div className="mt-2 mb-1 flex flex-wrap items-center gap-2">
              {res.montant_travaux != null && (
                <span className="inline-flex items-center text-xs text-orange-700 bg-orange-50 border border-orange-100 rounded-lg px-3 py-1.5 font-medium">
                  Montant : {new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(res.montant_travaux)}
                </span>
              )}
              {res.devis_url && (
                <a href={buildCoproStorageDownloadHref(coproprieteId, res.devis_url)} target="_blank" rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs text-orange-600 hover:text-orange-800 bg-orange-50 border border-orange-100 rounded-lg px-3 py-1.5 transition-colors">
                  <FileText size={12} /> Voir le devis
                </a>
              )}
            </div>
          )}
          {canVote ? (
            hasPresences && voteurs.length > 0 ? (
              <VoteParCopro
                // Une feuille de présence modifiée change les votants : la saisie repart de la base.
                key={voteurs.map((p) => p.coproprietaire_id).join()}
                agId={agId}
                resolutionId={res.id}
                resolutionStatut={res.statut}
                majorite={res.majorite ?? null}
                typeResolution={res.type_resolution ?? null}
                tantiemesMap={tantiemesMap}
                totalTantiemes={totalTantiemes}
                initialVotes={votesCopro
                  .filter((v) => v.resolution_id === res.id)
                  .map((v) => ({ coproprietaire_id: v.coproprietaire_id, vote: v.vote as 'pour' | 'contre' | 'abstention' }))}
                initialResultat={res.resultat ?? null}
                presences={voteurs}
                coproprietaires={coproprietaires}
                canEdit={agStatut === 'en_cours'}
                designationResultats={res.designation_resultats ?? null}
                initialBudgetPostes={res.budget_postes ?? null}
                initialFondsTravaux={res.fonds_travaux_montant ?? null}
                initialDateFinMandat={res.date_fin_mandat ?? null}
              />
            ) : (
              <p className="mt-2 text-xs text-gray-400 italic">
                Complétez la feuille de présence pour saisir les votes.
              </p>
            )
          ) : !isPreLaunch ? (
            <div>
              {(res.resultat?.tours.length ?? 0) > 1 && (
                <p className="mt-2 text-xs text-gray-500">
                  Résultat du second vote immédiat : {MAJORITE_LABELS[res.resultat!.tours[1].majorite]}
                </p>
              )}
              {(() => {
                const desig = res.designation_resultats as { id: string; nom: string; prenom: string }[] | null;
                if (cfg?.designation && res.statut === 'approuvee' && desig && desig.length > 0) {
                  return (
                    <div className="mt-2 text-xs text-indigo-700 bg-indigo-50 rounded-lg px-3 py-2">
                      <span className="font-medium">Désigné{desig.length > 1 ? 's' : ''} : </span>
                      {desig.map((d) => `${d.prenom} ${d.nom}`).join(', ')}
                    </div>
                  );
                }
                return null;
              })()}
              {res.fonds_travaux_montant != null && (
                <div className="mt-2 text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2">
                  <span className="font-medium">Cotisation fonds de travaux : </span>
                  {new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(res.fonds_travaux_montant)}
                </div>
              )}
              {res.montant_travaux != null && (
                <div className="mt-2 text-xs text-orange-700 bg-orange-50 rounded-lg px-3 py-2">
                  <span className="font-medium">Montant des travaux : </span>
                  {new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(res.montant_travaux)}
                </div>
              )}
              {res.devis_url && (
                <a href={buildCoproStorageDownloadHref(coproprieteId, res.devis_url)} target="_blank" rel="noopener noreferrer"
                  className="mt-2 inline-flex items-center gap-1.5 text-xs text-orange-600 hover:text-orange-800 bg-orange-50 rounded-lg px-3 py-2 transition-colors">
                  <FileText size={12} /> Voir le devis
                </a>
              )}
              {!cfg?.designation && (
                <div className="flex items-center gap-4 mt-2 text-xs text-gray-400">
                  <span className="flex items-center gap-1 text-green-600">
                    <CheckCircle size={12} /> Pour : {res.voix_pour ?? 0} tant.
                  </span>
                  <span className="flex items-center gap-1 text-red-500">
                    <XCircle size={12} /> Contre : {res.voix_contre ?? 0} tant.
                  </span>
                  <span className="flex items-center gap-1">
                    ○ Abst. : {res.voix_abstention ?? 0} tant.
                  </span>
                </div>
              )}
              {tr === 'calendrier_financement' && (res.budget_postes?.length ?? 0) > 0 && (
                <div className="mt-2 text-xs text-green-700 bg-green-50 rounded-lg px-3 py-2">
                  <DatesAppel postes={res.budget_postes!} />
                </div>
              )}
              {tr !== 'calendrier_financement' && (res.budget_postes?.length ?? 0) > 0 && (
                <div className="mt-2 border border-indigo-100 rounded-lg overflow-hidden text-xs">
                  <div className="bg-indigo-50 px-3 py-1.5 text-[11px] font-semibold text-indigo-700 uppercase tracking-wide">
                    Budget voté —{' '}
                    {new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(
                      (res.budget_postes ?? []).reduce((s, p) => s + p.montant, 0)
                    )}
                  </div>
                  <table className="w-full">
                    <tbody>
                      {(res.budget_postes ?? []).map((p, i) => (
                        <tr key={i} className="border-t border-gray-100">
                          <td className="px-3 py-1.5 text-gray-700">
                            <div>
                              <div>{p.libelle}</div>
                              <div className="text-[10px] text-gray-400">
                                {LABELS_CATEGORIE[p.categorie ?? 'autre'] ?? 'Autre'} · {formatRepartitionScope(p.repartition_type, p.repartition_cible)}
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-1.5 text-right font-semibold text-gray-900">
                            {new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(p.montant)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {canEdit && <ResolutionEdit resolution={res} onUpdated={onResolutionUpdated} specialChargesEnabled={specialChargesEnabled} />}
          {canEdit && <ResolutionDelete resolutionId={res.id} onDeleted={onResolutionDeleted} />}
        </div>
      </div>
    </div>
  );
}

// ── Conteneur DnD ────────────────────────────────────────────

export default function ResolutionList({
  resolutions: initialResolutions,
  agStatut,
  canEdit,
  ...rest
}: ResolutionListProps) {
  const supabase = createClient();
  const [resolutions, setResolutions] = useState(initialResolutions);
  const [source, setSource] = useState(initialResolutions);

  // Rafraîchissement serveur : la liste locale repart des nouvelles données.
  if (source !== initialResolutions) {
    setSource(initialResolutions);
    setResolutions(initialResolutions);
  }

  const handleResolutionUpdated = (updated: AnyResolution) => {
    setResolutions((prev) => prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)));
  };

  const handleResolutionDeleted = (resolutionId: string) => {
    const remaining = resolutions.filter((r) => r.id !== resolutionId).map((r, i) => ({ ...r, numero: i + 1 }));
    setResolutions(remaining);
    void Promise.all(
      remaining
        .filter((r) => resolutions.find((old) => old.id === r.id)?.numero !== r.numero)
        .map((r) => supabase.from('resolutions').update({ numero: r.numero }).eq('id', r.id))
    );
  };

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = resolutions.findIndex((r) => r.id === active.id);
    const newIndex = resolutions.findIndex((r) => r.id === over.id);
    const previous = resolutions;
    const reordered = arrayMove(resolutions, oldIndex, newIndex).map((r, i) => ({ ...r, numero: i + 1 }));
    setResolutions(reordered);
    const updates = await Promise.all(
      reordered.map((r, i) => supabase.from('resolutions').update({ numero: i + 1 }).eq('id', r.id))
    );
    if (updates.some((u) => u.error)) {
      setResolutions(previous);
    }
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={canEdit ? handleDragEnd : undefined}
    >
      <SortableContext items={resolutions.map((r) => r.id)} strategy={verticalListSortingStrategy}>
        <div className="space-y-2">
          {resolutions.map((res) => (
            <SortableCard
              key={res.id}
              res={res}
              agStatut={agStatut}
              canEdit={canEdit}
              onResolutionUpdated={handleResolutionUpdated}
              onResolutionDeleted={handleResolutionDeleted}
              {...rest}
            />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}
