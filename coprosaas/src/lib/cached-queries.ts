// ============================================================
// Requêtes côté serveur du tableau de bord et de la navigation.
// Utilise le client service role (admin) pour ne pas dépendre des
// cookies de session — les données sont scopées par userId / coproId.
//
// Les montants du tableau de bord ne sont pas mis en cache entre deux
// requêtes (React cache uniquement) : un paiement ou une dépense doit
// être visible immédiatement. Seules les données de navigation et les
// notifications passent par unstable_cache.
//
// Tags d'invalidation :
//   layout-{userId}            → getDashboardLayoutData
//   lots-{coproId}             → getLots
//   coproprietaires-{coproId}  → getCoproprietaires
//   dashboard-{coproId}        → notifications
// ============================================================
import { cache } from 'react';
import { unstable_cache, revalidateTag } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/admin';
import { buildDashboardUnpaidSnapshot } from '@/lib/dashboard-data';
import { buildCoproBellNotifications, buildSyndicBellNotifications } from '@/lib/notification-hierarchy';
import {
  arrondi,
  brouillonsAPublier,
  construireBilan,
  echeancesACreer,
  estAppelEmis,
  premiereAnneeDisponible,
  type AgBrute,
  type AppelBrut,
  type DepenseBrute,
  type LigneBrute,
  type ResolutionBrute,
} from '@/lib/bilan-exercice';
import { aujourdhuiParis, exerciceAppel } from '@/lib/exercice';
import type { AppNotification } from '@/types';

type SupabaseResult = { data?: unknown; error?: { message?: string } | null };

function assertSupabaseSuccess(context: string, result: SupabaseResult) {
  if (result.error) {
    throw new Error(`[${context}] ${result.error.message ?? 'Supabase query failed'}`);
  }
}

const TAILLE_PAGE = 1000;

/** Lit toutes les lignes : PostgREST en renvoie 1 000 au maximum par requête. */
async function toutesLesLignes<T>(
  context: string,
  requete: (debut: number, fin: number) => PromiseLike<SupabaseResult>,
): Promise<T[]> {
  const lignes: T[] = [];
  for (let debut = 0; ; debut += TAILLE_PAGE) {
    const resultat = await requete(debut, debut + TAILLE_PAGE - 1);
    assertSupabaseSuccess(context, resultat);
    const page = (resultat.data ?? []) as T[];
    lignes.push(...page);
    if (page.length < TAILLE_PAGE) return lignes;
  }
}

function safeRevalidateTag(tag: string) {
  try {
    // Expiration immédiate : la page suivante ne doit pas resservir l'ancienne valeur.
    revalidateTag(tag, { expire: 0 });
  } catch {
    // Les tests unitaires exécutent parfois ces helpers hors contexte App Router.
  }
}

// ── Helpers d'invalidation (à appeler depuis les Server Actions) ──────────────
export function invalidateLayoutCache(userId: string) {
  safeRevalidateTag(`layout-${userId}`);
}
export function invalidateLotsCache(coproId: string) {
  safeRevalidateTag(`lots-${coproId}`);
}
export function invalidateCoproprietairesCache(coproId: string) {
  safeRevalidateTag(`coproprietaires-${coproId}`);
}
export function invalidateDashboardCache(coproId: string) {
  safeRevalidateTag(`dashboard-${coproId}`);
}

// ── Profil + copropriétés (layout global) ────────────────────────────────────
// Cache : 30 s par utilisateur — invalider via invalidateLayoutCache(userId)
export function getDashboardLayoutData(userId: string, userEmail: string) {
  return unstable_cache(
    async () => {
      const admin = createAdminClient();
      const [
        { data: profile },
        { data: syndicCopros },
        { data: coproRows },
        { data: coproRowsByEmail },
      ] = await Promise.all([
        admin.from('profiles').select('full_name').eq('id', userId).single(),
        admin
          .from('coproprietes')
          .select('id, nom, adresse, ville')
          .eq('syndic_id', userId)
          .order('nom'),
        admin
          .from('coproprietaires')
          .select('copropriete_id, coproprietes(id, nom, adresse, ville)')
          .eq('user_id', userId),
        // Fallback pour les copropriétaires non encore liés (user_id non renseigné)
        admin
          .from('coproprietaires')
          .select('copropriete_id, coproprietes(id, nom, adresse, ville)')
          .eq('email', userEmail)
          .is('user_id', null),
      ]);
      return { profile, syndicCopros, coproRows, coproRowsByEmail };
    },
    ['layout-data', userId],
    { tags: [`layout-${userId}`], revalidate: 30 },
  )();
}

// ── Lots d'une copropriété ────────────────────────────────────────────────────
// Cache : 60 s — invalider via invalidateLotsCache(coproId)
export function getLots(coproId: string) {
  return unstable_cache(
    async () => {
      const admin = createAdminClient();
      const { data } = await admin
        .from('lots')
        .select('id, numero, type, tantiemes, coproprietaire_id, batiment, groupes_repartition, tantiemes_groupes')
        .eq('copropriete_id', coproId)
        .order('position', { ascending: true, nullsFirst: false });
      return data ?? [];
    },
    ['lots', coproId],
    { tags: [`lots-${coproId}`], revalidate: 60 },
  )();
}

// ── Copropriétaires d'une copropriété ─────────────────────────────────────────
// Cache : 30 s — invalider via invalidateCoproprietairesCache(coproId)
export function getCoproprietaires(coproId: string) {
  return unstable_cache(
    async () => {
      const admin = createAdminClient();
      const { data } = await admin
        .from('coproprietaires')
        .select('id, nom, prenom, raison_sociale, user_id, email')
        .eq('copropriete_id', coproId)
        .order('nom');
      return data ?? [];
    },
    ['coproprietaires', coproId],
    { tags: [`coproprietaires-${coproId}`], revalidate: 30 },
  )();
}

// ── Données de gestion d'une copropriété (une seule lecture par requête) ─────
const chargerDonneesCopro = cache(async (coproId: string) => {
  const admin = createAdminClient();

  const [appels, depenses, ags, coproprietaires, incidents, exercices, lotsResult] = await Promise.all([
    // select('*') : la colonne « exercice » n'existe qu'après sa migration.
    toutesLesLignes<AppelBrut>('dashboard appels', (debut, fin) =>
      admin.from('appels_de_fonds').select('*').eq('copropriete_id', coproId).order('id').range(debut, fin)),
    toutesLesLignes<DepenseBrute>('dashboard depenses', (debut, fin) =>
      admin.from('depenses').select('id, titre, montant, date_depense, categorie').eq('copropriete_id', coproId).order('id').range(debut, fin)),
    toutesLesLignes<AgBrute>('dashboard assemblees', (debut, fin) =>
      admin.from('assemblees_generales').select('id, titre, date_ag, statut, pv_envoye_le').eq('copropriete_id', coproId).order('id').range(debut, fin)),
    toutesLesLignes<{ id: string; solde: number | null }>('dashboard coproprietaires', (debut, fin) =>
      admin.from('coproprietaires').select('id, solde').eq('copropriete_id', coproId).order('id').range(debut, fin)),
    toutesLesLignes<{ id: string; titre: string; statut: string; priorite: string; date_declaration: string; nature?: string | null }>('dashboard incidents', (debut, fin) =>
      admin.from('incidents').select('id, titre, statut, priorite, date_declaration, nature').eq('copropriete_id', coproId).neq('statut', 'resolu').order('id').range(debut, fin)),
    toutesLesLignes<{ annee: number; statut: string }>('dashboard exercices', (debut, fin) =>
      admin.from('exercices').select('annee, statut').eq('copropriete_id', coproId).order('annee').range(debut, fin)),
    admin.from('lots').select('id', { count: 'exact', head: true }).eq('copropriete_id', coproId),
  ]);
  assertSupabaseSuccess('dashboard lots', lotsResult);

  // Les identifiants sont envoyés par paquets pour ne pas dépasser la longueur d'URL.
  const parPaquets = async <T,>(ids: string[], lire: (paquet: string[]) => Promise<T[]>) => {
    const paquets: string[][] = [];
    for (let i = 0; i < ids.length; i += 100) paquets.push(ids.slice(i, i + 100));
    return (await Promise.all(paquets.map(lire))).flat();
  };

  const [resolutions, lignes] = await Promise.all([
    parPaquets(ags.map((ag) => ag.id), (ids) => toutesLesLignes<ResolutionBrute>('dashboard resolutions', (debut, fin) =>
      admin
        .from('resolutions')
        .select('id, ag_id, titre, statut, type_resolution, budget_postes, fonds_travaux_montant, montant_travaux')
        .in('ag_id', ids)
        .in('type_resolution', ['budget_previsionnel', 'revision_budget', 'fonds_travaux', 'revision_fonds_travaux', 'calendrier_financement', 'travaux'])
        .order('id')
        .range(debut, fin))),
    parPaquets(appels.filter(estAppelEmis).map((appel) => appel.id), (ids) => toutesLesLignes<LigneBrute>('dashboard lignes', (debut, fin) =>
      admin
        .from('lignes_appels_de_fonds')
        .select('appel_de_fonds_id, coproprietaire_id, montant_du, paye')
        .in('appel_de_fonds_id', ids)
        .order('id')
        .range(debut, fin))),
  ]);

  return { appels, depenses, ags, coproprietaires, incidents, exercices, resolutions, lignes, nbLots: lotsResult.count ?? 0 };
});

type DonneesCopro = Awaited<ReturnType<typeof chargerDonneesCopro>>;

const DONNEES_VIDES: DonneesCopro = {
  appels: [], depenses: [], ags: [], coproprietaires: [], incidents: [], exercices: [], resolutions: [], lignes: [], nbLots: 0,
};

function lireDonnees(coproId: string) {
  return !coproId || coproId === 'none' ? Promise.resolve(DONNEES_VIDES) : chargerDonneesCopro(coproId);
}

// ── Dashboard syndic : situation du moment ───────────────────────────────────
export async function getSyndicDashboardSnapshot(coproId: string) {
  const donnees = await lireDonnees(coproId);
  const maintenant = new Date();
  const aujourdhui = aujourdhuiParis(maintenant);
  const nowTs = maintenant.getTime();
  const jour = 24 * 60 * 60 * 1000;

  const appelsParId = new Map(donnees.appels.map((appel) => [appel.id, appel]));
  const lignes = donnees.lignes.map((ligne, index) => {
    const appel = appelsParId.get(ligne.appel_de_fonds_id);
    return {
      id: String(index),
      appelId: ligne.appel_de_fonds_id,
      coproprietaire_id: ligne.coproprietaire_id,
      montant_du: ligne.montant_du,
      paye: ligne.paye,
      date_echeance: appel?.date_echeance ?? null,
      appel_statut: appel?.statut ?? null,
      // La page des appels classe par exercice, qui peut différer de l'année d'échéance.
      exercice: appel ? exerciceAppel(appel) : null,
    };
  });
  const impayes = buildDashboardUnpaidSnapshot({ lignes, today: aujourdhui });
  const nbAppelsImpayes = new Set(
    lignes
      .filter((l) => !l.paye && (l.montant_du ?? 0) > 0 && l.date_echeance && l.date_echeance < aujourdhui)
      .map((l) => l.appelId),
  ).size;

  const incidents = donnees.incidents.filter((incident) => incident.nature !== 'travaux');
  const ilYASeptJours = new Date(nowTs - 7 * jour);
  const parDate = <T extends { date_ag: string }>(a: T, b: T) => a.date_ag.localeCompare(b.date_ag);

  const prochaines = donnees.ags
    .filter((ag) => ag.statut !== 'terminee' && ag.statut !== 'annulee' && Date.parse(ag.date_ag) >= nowTs)
    .sort(parDate)
    .slice(0, 3);
  const prochaineAG = prochaines[0] ?? null;
  const joursAvantAG = prochaineAG ? Math.ceil((Date.parse(prochaineAG.date_ag) - nowTs) / jour) : null;
  const agEnCours = donnees.ags.filter((ag) => ag.statut === 'en_cours').sort(parDate).at(-1) ?? null;
  const agTermineeSansPV = donnees.ags
    .filter((ag) => ag.statut === 'terminee' && !ag.pv_envoye_le && Date.parse(ag.date_ag) >= nowTs - 60 * jour)
    .sort(parDate)
    .at(-1) ?? null;

  const parEcheance = (a: AppelBrut, b: AppelBrut) => (a.date_echeance ?? '').localeCompare(b.date_echeance ?? '');
  const publies = donnees.appels.filter((appel) => appel.statut === 'publie').sort(parEcheance);
  const prochainAppel = publies.find((a) => a.emailed_at && a.date_echeance && a.date_echeance >= aujourdhui);
  const brouillons = brouillonsAPublier(donnees.appels, maintenant);

  return {
    nbLots: donnees.nbLots,
    nbCoproprietaires: donnees.coproprietaires.length,
    soldesDus: arrondi(donnees.coproprietaires.reduce((total, c) => total + Math.max(c.solde ?? 0, 0), 0)),
    ...impayes,
    nbAppelsImpayes,
    premiereAnneeImpayee: lignes
      .filter((l) => !l.paye && (l.montant_du ?? 0) > 0 && l.date_echeance && l.date_echeance < aujourdhui)
      .reduce<number | null>((min, l) => Math.min(min ?? 9999, l.exercice ?? 9999), null),
    nbIncidentsOuverts: incidents.length,
    incidentsAnciens: incidents.filter(
      (incident) => incident.statut === 'ouvert' && new Date(incident.date_declaration) < ilYASeptJours,
    ),
    nbAppelsBrouillon: brouillons.length,
    anneeBrouillon: brouillons[0] ? exerciceAppel(brouillons[0]) : null,
    appelsSansEmail: publies
      .filter((appel) => !appel.emailed_at)
      .slice(0, 5)
      .map((appel) => ({ id: appel.id, titre: appel.titre, date_echeance: appel.date_echeance, exercice: exerciceAppel(appel) })),
    prochainAppelAVenir: prochainAppel?.date_echeance
      ? { id: prochainAppel.id, titre: prochainAppel.titre, date_echeance: prochainAppel.date_echeance, exercice: exerciceAppel(prochainAppel) }
      : null,
    echeancesACreer: echeancesACreer(donnees, maintenant),
    assemblees: prochaines,
    prochaineAG,
    joursAvantAG,
    agUrgente: joursAvantAG !== null && joursAvantAG <= 30,
    agEnCours,
    agTermineeSansPV,
    aDejaUnAppel: donnees.appels.some(estAppelEmis),
    aDejaUneAG: donnees.ags.length > 0,
  };
}

// ── Dashboard syndic : bilan d'un exercice ───────────────────────────────────
export async function getBilanSyndic(coproId: string, annee: number) {
  const donnees = await lireDonnees(coproId);
  return {
    bilan: construireBilan(donnees, annee),
    premiereAnnee: premiereAnneeDisponible(donnees),
    regularisationCloturee: donnees.exercices.some((e) => e.annee === annee && e.statut === 'cloture'),
    fondsTravauxCumule: arrondi(
      donnees.appels
        .filter(estAppelEmis)
        .reduce(
          (total, a) => total + (a.type_appel === 'fonds_travaux' ? a.montant_total ?? 0 : a.montant_fonds_travaux ?? 0),
          0,
        ),
    ),
  };
}

// ── Dashboard copropriétaire : snapshot personnel ────────────────────────────
export const getCoproprietaireDashboardSnapshot = cache(async (userId: string, coproId: string) => {
  const admin = createAdminClient();
  const nowTs = Date.now();
  const valide = Boolean(userId && coproId && coproId !== 'none');

  // Un même utilisateur peut avoir plusieurs fiches (SCI et personne physique).
  const ficheResult = valide
    ? await admin
        .from('coproprietaires')
        .select('id, nom, prenom, raison_sociale, solde, solde_fonds_travaux')
        .eq('copropriete_id', coproId)
        .eq('user_id', userId)
        .order('id')
    : { data: [], error: null };
  const assembleesResult = valide
    ? await admin
        .from('assemblees_generales')
        .select('id, titre, date_ag, statut')
        .eq('copropriete_id', coproId)
        .gte('date_ag', aujourdhuiParis())
        .neq('statut', 'creation')
        .neq('statut', 'terminee')
        .neq('statut', 'annulee')
        .order('date_ag', { ascending: true })
        .limit(3)
    : { data: [], error: null };
  assertSupabaseSuccess('dashboard copro fiche', ficheResult);
  assertSupabaseSuccess('dashboard copro assemblees', assembleesResult);

  const fiches = ficheResult.data ?? [];
  const fiche = fiches[0] ?? null;
  const ficheIds = fiches.map((f) => f.id);
  const solde = arrondi(fiches.reduce((total, f) => total + (f.solde ?? 0), 0));

  type LigneImpayee = { id: string; montant_du: number; appels_de_fonds: unknown };
  const lignes = fiche
    ? await toutesLesLignes<LigneImpayee>('dashboard copro charges impayees', (debut, fin) =>
        admin
          .from('lignes_appels_de_fonds')
          .select('id, montant_du, appels_de_fonds!inner(id, titre, date_echeance, statut)')
          .in('coproprietaire_id', ficheIds)
          .eq('paye', false)
          .gt('montant_du', 0)
          // Les brouillons et les appels annulés ne sont pas dus.
          .in('appels_de_fonds.statut', ['publie', 'confirme'])
          .order('id')
          .range(debut, fin))
    : [];

  const chargesImpayees = lignes
    .map((ligne) => ({
      id: ligne.id,
      montant_du: ligne.montant_du,
      appel: (ligne.appels_de_fonds ?? null) as { id: string; titre: string; date_echeance: string | null } | null,
    }))
    .sort((a, b) => (a.appel?.date_echeance ?? '').localeCompare(b.appel?.date_echeance ?? ''));

  const balanceEventsResult = fiche
    ? await admin
        .from('coproprietaire_balance_events')
        .select('id, event_date, source_type, account_type, label, reason, amount, balance_after, created_at')
        .in('coproprietaire_id', ficheIds)
        .order('event_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(12)
    : { data: [], error: null };
  assertSupabaseSuccess('dashboard copro balance events', balanceEventsResult);

  const assembleesUpcoming = assembleesResult.data ?? [];
  const prochaineAG = assembleesUpcoming[0] ?? null;

  return {
    fiche: fiche
      ? { id: fiche.id, nom: fiche.nom, prenom: fiche.prenom, raison_sociale: fiche.raison_sociale, solde }
      : null,
    assembleesUpcoming,
    chargesImpayees,
    prochaineAG,
    joursAvantAG: prochaineAG
      ? Math.ceil((Date.parse(prochaineAG.date_ag) - nowTs) / (1000 * 60 * 60 * 24))
      : null,
    solde,
    soldeFondsTravaux: arrondi(fiches.reduce((total, f) => total + (f.solde_fonds_travaux ?? 0), 0)),
    displayFirstName: (fiche?.raison_sociale || fiche?.prenom || fiche?.nom || '').split(' ')[0] || null,
    balanceEvents: balanceEventsResult.data ?? [],
  };
});

// ── Notifications syndic ──────────────────────────────────────────────────────
// Cache : 30 secondes par copropriété
export function getSyndicNotifications(coproId: string): Promise<AppNotification[]> {
  return unstable_cache(
    async () => buildSyndicBellNotifications(await getSyndicDashboardSnapshot(coproId)),
    ['syndic-notifications', coproId],
    { revalidate: 30, tags: [`dashboard-${coproId}`] },
  )();
}

// ── Notifications copropriétaire ──────────────────────────────────────────────
// Cache : 30 secondes par utilisateur + copropriété
export function getCoproNotifications(userId: string, coproId: string): Promise<AppNotification[]> {
  return unstable_cache(
    async () => {
      const admin = createAdminClient();
      const [snapshot, incidentsResult] = await Promise.all([
        getCoproprietaireDashboardSnapshot(userId, coproId),
        admin
          .from('incidents')
          .select('id, titre, statut, priorite')
          .eq('copropriete_id', coproId)
          .in('statut', ['ouvert', 'en_cours'])
          .order('priorite', { ascending: false })
          .limit(3),
      ]);

      assertSupabaseSuccess('dashboard copro notifications incidents', incidentsResult);

      if (!snapshot.fiche) return [];

      return buildCoproBellNotifications({
        solde: snapshot.solde,
        chargesImpayees: snapshot.chargesImpayees,
        prochaineAG: snapshot.prochaineAG,
        joursAvantAG: snapshot.joursAvantAG,
        incidentsActifs: incidentsResult.data ?? [],
        balanceEvents: snapshot.balanceEvents as Parameters<typeof buildCoproBellNotifications>[0]['balanceEvents'],
      });
    },
    ['copropriétaire-notifications', userId, coproId],
    { revalidate: 30, tags: [`dashboard-${coproId}`] },
  )();
}
