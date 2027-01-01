// ============================================================
// Route : POST /api/ag/[agId]/resolutions/[resolutionId]/vote
// Le résultat est calculé ici à partir des votes et de la feuille de présence,
// puis figé avec les noms des votants pour le procès-verbal.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { agRpcError, requireAgSyndic, syndicCoproprietaireIds } from '@/lib/ag-server';
import {
  assimilerDefaillants, decider, estAmendee, figerResultat, isVotant, MAJORITE_LABELS, toMajorite,
  type ProjetResolution, type VoteValue,
} from '@/lib/ag-votes';
import { LABELS_CATEGORIE, TYPES_RESOLUTION } from '@/lib/utils';

const fail = (message: string, status = 400) => NextResponse.json({ message }, { status });
const VOTES = new Set(['pour', 'contre', 'abstention']);
const isDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && new Date(`${value}T00:00:00Z`).toJSON()?.slice(0, 10) === value;

function lireVotes(value: unknown, votants: Set<string>): Record<string, VoteValue> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length !== votants.size || !entries.every(([id, vote]) => votants.has(id) && VOTES.has(vote as string))) return null;
  return Object.fromEntries(entries) as Record<string, VoteValue>;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ agId: string; resolutionId: string }> },
) {
  const { agId, resolutionId } = await params;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return fail('Requête invalide.');

  const access = await requireAgSyndic(agId);
  if ('response' in access) return access.response;
  const { user, admin, context } = access;

  if (context.ag.statut !== 'en_cours') return fail("Les votes ne sont possibles que pendant l'assemblée.", 409);
  const resolution = context.resolutions.find((r) => r.id === resolutionId);
  if (!resolution) return fail('Résolution introuvable.', 404);

  const save = async (votes: Record<string, VoteValue>, champs: Record<string, unknown>) => {
    const { error } = await admin.rpc('ag_enregistrer_vote', {
      p_ag_id: agId,
      p_resolution_id: resolutionId,
      p_user_id: user.id,
      p_votes: Object.entries(votes).map(([coproprietaire_id, vote]) => ({ coproprietaire_id, vote })),
      p_champs: champs,
    });
    return error ? agRpcError(error) : null;
  };

  const projet: ProjetResolution = resolution.resultat?.projet ?? {
    budget_postes: resolution.budget_postes,
    fonds_travaux_montant: resolution.fonds_travaux_montant,
  };

  if (body.reporter === true) {
    // Le projet d'origine reste connu si la résolution, déjà amendée, est revotée.
    const resultat = resolution.resultat?.projet
      ? { totalVoix: context.voting.totalVoix, nbMembres: context.voting.nbMembres, tours: [], projet }
      : null;
    const champs = { statut: 'reportee', voix_pour: 0, voix_contre: 0, voix_abstention: 0, resultat, designation_resultats: null };
    return await save({}, champs) ?? NextResponse.json({ statut: 'reportee', champs });
  }

  const votants = new Set(context.presences.filter(isVotant).map((p) => p.coproprietaire_id));
  if (votants.size === 0) return fail("Aucun copropriétaire présent, représenté ou ayant voté par correspondance.", 422);
  const votes = lireVotes(body.votes, votants);
  if (!votes) return fail('Saisissez le vote de chaque copropriétaire participant.', 422);
  const secondVotes = body.secondVotes == null ? null : lireVotes(body.secondVotes, votants);
  if (body.secondVotes != null && !secondVotes) return fail('Saisissez le second vote de chaque copropriétaire participant.', 422);

  const type = resolution.type_resolution ? TYPES_RESOLUTION[resolution.type_resolution] : undefined;
  const champs: Record<string, unknown> = {};

  if (type?.designation) {
    const ids = Array.isArray(body.designations) ? [...new Set(body.designations.filter((id): id is string => typeof id === 'string'))] : [];
    if (ids.length === 0 || (!type.multiple && ids.length > 1)) return fail('Sélectionnez la personne désignée.', 422);
    const isSyndicElection = resolution.type_resolution === 'designation_syndic';
    const syndicIds = resolution.type_resolution === 'president_seance'
      ? await syndicCoproprietaireIds(admin, context.ag.copropriete_id, user.id)
      : [];

    const designations = [];
    for (const id of ids) {
      if (id === '__autre__' && isSyndicElection) {
        const nom = typeof body.autreNom === 'string' ? body.autreNom.trim().slice(0, 200) : '';
        if (!nom) return fail('Indiquez le nom du syndic extérieur.', 422);
        designations.push({ id, nom, prenom: '' });
        continue;
      }
      const membre = context.membres.find((m) => m.id === id);
      if (!membre || !votants.has(id)) return fail('La personne désignée doit participer à la réunion.', 422);
      if (syndicIds.includes(id)) return fail('Le syndic ne peut pas présider la séance (article 22).', 422);
      designations.push({ id, nom: membre.nom, prenom: '' });
    }
    champs.designation_resultats = designations;
    if (isSyndicElection) champs.date_fin_mandat = isDate(body.dateFinMandat) ? body.dateFinMandat : null;
  }

  if (type?.hasBudget && Array.isArray(body.budgetPostes)) {
    const postes = (body.budgetPostes as Record<string, unknown>[])
      .filter((p) => typeof p?.libelle === 'string' && p.libelle.trim())
      .map((p) => ({
        libelle: (p.libelle as string).trim(),
        montant: Number(p.montant) || 0,
        categorie: typeof p.categorie === 'string' && Object.hasOwn(LABELS_CATEGORIE, p.categorie) ? p.categorie : 'autre',
        repartition_type: p.repartition_type === 'groupe' ? 'groupe' : 'generale',
        repartition_cible: p.repartition_type === 'groupe' && typeof p.repartition_cible === 'string' ? p.repartition_cible : null,
      }));
    if (postes.some((p) => p.montant < 0)) return fail('Un montant de budget ne peut pas être négatif.');
    champs.budget_postes = postes.length > 0 ? postes : null;
  }
  if (resolution.type_resolution === 'calendrier_financement') {
    const dates = Array.isArray(body.echeancierDates) ? body.echeancierDates.filter(isDate) : [];
    if (dates.length === 0) return fail("Indiquez au moins une date d'appel de fonds.", 422);
    champs.budget_postes = dates.map((date) => ({ libelle: date, montant: 0 }));
  }
  if (type?.hasFondsTravaux && 'fondsTravaux' in body) {
    const montant = body.fondsTravaux === '' || body.fondsTravaux == null ? null : Number(body.fondsTravaux);
    if (montant !== null && !(montant >= 0)) return fail('Montant de la cotisation invalide.');
    champs.fonds_travaux_montant = montant;
  }

  const final: ProjetResolution = {
    budget_postes: 'budget_postes' in champs ? champs.budget_postes as ProjetResolution['budget_postes'] : resolution.budget_postes,
    fonds_travaux_montant: 'fonds_travaux_montant' in champs
      ? champs.fonds_travaux_montant as number | null
      : resolution.fonds_travaux_montant,
  };
  const amendee = estAmendee(projet, final);
  const premier = amendee ? assimilerDefaillants(votes, context.presences) : { votes, assimiles: [] };
  const second = amendee && secondVotes ? assimilerDefaillants(secondVotes, context.presences).votes : secondVotes;

  const decision = decider(toMajorite(resolution.majorite), premier.votes, second, context.voting);
  if ('secondVoteRequis' in decision) {
    return NextResponse.json({
      message: `Un second vote immédiat est obligatoire : ${MAJORITE_LABELS[decision.secondVoteRequis]}.`,
      secondVoteRequis: decision.secondVoteRequis,
    }, { status: 409 });
  }

  const noms = Object.fromEntries(context.membres.map((m) => [m.id, m.nom]));
  const dernier = decision.tours[decision.tours.length - 1];
  Object.assign(champs, {
    statut: decision.statut,
    voix_pour: dernier.decompte.pour,
    voix_contre: dernier.decompte.contre,
    voix_abstention: dernier.decompte.abstention,
    resultat: {
      ...figerResultat(decision, context.voting, noms),
      ...(amendee ? {
        projet,
        assimiles: premier.assimiles.map((id) => ({ id, nom: noms[id] ?? '?', voix: context.voting.voix[id] ?? 0 })),
      } : {}),
    },
  });

  return await save(dernier.votes, champs) ?? NextResponse.json({ statut: decision.statut, champs });
}
