// ============================================================
// Route : POST /api/ag/[agId]/presences
// Enregistre la feuille de présence ; « lancer » démarre l'assemblée.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { agRpcError, requireAgSyndic, syndicCoproprietaireId } from '@/lib/ag-server';
import { verifierPouvoirs, type PresenceLike } from '@/lib/ag-votes';
import { logEventForEmail } from '@/lib/user-event-log';

const STATUTS = new Set(['present', 'represente', 'correspondance', 'absent']);

export async function POST(request: NextRequest, { params }: { params: Promise<{ agId: string }> }) {
  const { agId } = await params;
  const body = await request.json().catch(() => null) as { lancer?: unknown; presences?: unknown } | null;
  const rows = Array.isArray(body?.presences) ? body.presences as Record<string, unknown>[] : null;
  if (!rows?.length || !rows.every((r) => typeof r?.coproprietaire_id === 'string' && STATUTS.has(r.statut as string))) {
    return NextResponse.json({ message: 'Feuille de présence invalide.' }, { status: 400 });
  }

  const access = await requireAgSyndic(agId);
  if ('response' in access) return access.response;
  const { user, admin, context } = access;

  const presences: PresenceLike[] = rows.map((r) => {
    const represente = r.statut === 'represente';
    const mandataireId = represente && typeof r.represente_par_id === 'string' && r.represente_par_id ? r.represente_par_id : null;
    const nom = represente && !mandataireId && typeof r.represente_par_nom === 'string' ? r.represente_par_nom.trim() : '';
    return {
      coproprietaire_id: r.coproprietaire_id as string,
      statut: r.statut as string,
      represente_par_id: mandataireId,
      represente_par_nom: nom || null,
    };
  });

  const syndicId = await syndicCoproprietaireId(admin, context.ag.copropriete_id, user.id);
  const erreur = verifierPouvoirs(presences, context.voting, syndicId);
  if (erreur) return NextResponse.json({ message: erreur }, { status: 422 });

  const lancer = body?.lancer === true;
  const { error } = await admin.rpc('ag_enregistrer_presences', {
    p_ag_id: agId,
    p_user_id: user.id,
    p_presences: presences,
    p_lancer: lancer,
  });
  if (error) return agRpcError(error);

  if (lancer && user.email) {
    await logEventForEmail({
      email: user.email,
      eventType: 'ag_status_changed',
      label: 'Statut AG modifié : planifiee → en_cours',
      coproprieteId: context.ag.copropriete_id,
      metadata: { agId, oldStatus: 'planifiee', newStatus: 'en_cours' },
    });
  }

  return NextResponse.json({ message: lancer ? 'Assemblée démarrée.' : 'Feuille de présence enregistrée.' });
}
