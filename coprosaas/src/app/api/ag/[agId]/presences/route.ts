// ============================================================
// Route : POST /api/ag/[agId]/presences
// Enregistre la feuille de présence ; « lancer » démarre l'assemblée.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { agRpcError, requireAgSyndic, syndicCoproprietaireIds } from '@/lib/ag-server';
import { isVotant, verifierPouvoirs, type PresenceLike } from '@/lib/ag-votes';
import { logEventForEmail } from '@/lib/user-event-log';

const STATUTS = new Set(['present', 'represente', 'correspondance', 'absent']);

export async function POST(request: NextRequest, { params }: { params: Promise<{ agId: string }> }) {
  const { agId } = await params;
  const body = await request.json().catch(() => null) as { lancer?: unknown; presences?: unknown; reinitialiserVotes?: unknown } | null;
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

  const syndicIds = await syndicCoproprietaireIds(admin, context.ag.copropriete_id, user.id);
  const erreur = verifierPouvoirs(presences, context.voting, syndicIds);
  if (erreur) return NextResponse.json({ message: erreur }, { status: 422 });

  const lancer = body?.lancer === true;

  // Retirer un participant qui a déjà voté fausserait les résultats : ils sont annulés,
  // après confirmation, pour être revotés.
  const participants = new Set(presences.filter(isVotant).map((p) => p.coproprietaire_id));
  const retires = new Set<string>();
  const concernees = lancer ? [] : context.resolutions.filter((r) => {
    if (r.statut !== 'approuvee' && r.statut !== 'refusee') return false;
    const votants = [
      ...context.votes.filter((v) => v.resolution_id === r.id).map((v) => v.coproprietaire_id),
      ...(r.resultat?.tours ?? []).flatMap((t) => t.votants.map((v) => v.id)),
      ...(r.resultat?.assimiles ?? []).map((v) => v.id),
    ].filter((id) => !participants.has(id));
    votants.forEach((id) => retires.add(id));
    return votants.length > 0;
  });
  if (concernees.length > 0 && body?.reinitialiserVotes !== true) {
    const noms = context.membres.filter((m) => retires.has(m.id)).map((m) => m.nom).join(', ');
    return NextResponse.json({
      message: `${noms || 'Un participant retiré'} : vote déjà enregistré sur ${concernees.length > 1 ? 'les résolutions' : 'la résolution'} n° ${concernees.map((r) => r.numero).join(', ')}. S'il s'agit d'une erreur de saisie, confirmez : ces résultats seront effacés et les votes à ressaisir. S'il a seulement quitté la séance, ne modifiez pas sa présence.`,
      confirmationRequise: true,
    }, { status: 409 });
  }

  const { error } = await admin.rpc('ag_enregistrer_presences', {
    p_ag_id: agId,
    p_user_id: user.id,
    p_presences: presences,
    p_lancer: lancer,
  });
  if (error) return agRpcError(error);

  for (const resolution of concernees) {
    const projet = resolution.resultat?.projet;
    const { error: resetError } = await admin.rpc('ag_enregistrer_vote', {
      p_ag_id: agId,
      p_resolution_id: resolution.id,
      p_user_id: user.id,
      p_votes: [],
      p_champs: {
        statut: 'en_attente',
        voix_pour: 0,
        voix_contre: 0,
        voix_abstention: 0,
        resultat: projet
          ? { totalVoix: context.voting.totalVoix, nbMembres: context.voting.nbMembres, tours: [], projet }
          : null,
        designation_resultats: null,
      },
    });
    if (resetError) return agRpcError(resetError);
  }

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
