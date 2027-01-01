'use server';

// ============================================================
// Écriture des dépenses : contrôles et répartition côté serveur,
// dépense et répartition enregistrées ensemble.
// ============================================================
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { hasChargesSpecialesAddon, isSubscribed } from '@/lib/subscription';
import { repartirDepenseParLot, repartitionCouvre } from '@/lib/depense-repartition';
import { LABELS_CATEGORIE } from '@/lib/utils';

export interface DepenseSaisie {
  depenseId?: string;
  coproprieteId: string;
  titre: string;
  categorie: string;
  montant: number;
  date_depense: string;
  description: string | null;
  repartition_type: 'generale' | 'groupe';
  repartition_cible: string | null;
  /** Absent : le justificatif existant est conservé. null : il est retiré. */
  piece_jointe_url?: string | null;
}

type Admin = ReturnType<typeof createAdminClient>;
type RpcError = { code?: string; message: string };

const ECHEC = 'La dépense n’a pas pu être enregistrée. Réessayez.';

const ERREURS: Record<string, string> = {
  EXERCICE_CLOTURE: 'Cet exercice est clôturé : la dépense ne serait jamais régularisée. Datez-la de l’exercice en cours.',
  DEPENSE_NOT_FOUND: 'Dépense introuvable.',
  DEPENSE_ACCESS_DENIED: 'Accès non autorisé.',
  INVALID_REPARTITION: 'Répartition invalide : vérifiez les lots et les copropriétaires.',
};

const messageErreur = (error: RpcError) =>
  Object.entries(ERREURS).find(([code]) => error.message.includes(code))?.[1] ?? ECHEC;

/** La fonction SQL n'existe pas encore (migration non appliquée). */
const rpcAbsente = (error: RpcError) => error.code === 'PGRST202' || error.code === '42883';

async function verifierSyndic(coproprieteId: string): Promise<{ error: string } | { userId: string; admin: Admin }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const { data: copro } = await supabase
    .from('coproprietes')
    .select('id, plan')
    .eq('id', coproprieteId)
    .eq('syndic_id', user.id)
    .maybeSingle();
  if (!copro) return { error: ERREURS.DEPENSE_ACCESS_DENIED };
  if (!isSubscribed(copro.plan)) return { error: 'Abonnement requis pour gérer les dépenses.' };

  return { userId: user.id, admin: createAdminClient() };
}

async function exerciceCloture(admin: Admin, coproprieteId: string, dates: string[]): Promise<string | null> {
  const annees = [...new Set(dates.map((date) => Number(date.slice(0, 4))))];
  const { data, error } = await admin
    .from('exercices')
    .select('id')
    .eq('copropriete_id', coproprieteId)
    .eq('statut', 'cloture')
    .in('annee', annees)
    .limit(1);
  if (error) return ECHEC;
  return data?.length ? ERREURS.EXERCICE_CLOTURE : null;
}

function dateValide(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export async function enregistrerDepense(saisie: DepenseSaisie): Promise<{ error?: string; id?: string }> {
  const titre = saisie.titre.trim();
  const montant = Math.round(saisie.montant * 100) / 100;
  const cible = saisie.repartition_type === 'groupe' ? saisie.repartition_cible || null : null;
  const type = cible ? 'groupe' : 'generale';
  if (!titre || !Number.isFinite(montant) || montant < 0 || !dateValide(saisie.date_depense)
    || !(saisie.categorie in LABELS_CATEGORIE)) {
    return { error: 'Vérifiez le titre, la catégorie, le montant et la date.' };
  }

  const acces = await verifierSyndic(saisie.coproprieteId);
  if ('error' in acces) return acces;
  const { userId, admin } = acces;

  let ancienne: {
    montant: number; date_depense: string; categorie: string;
    repartition_type: string | null; repartition_cible: string | null;
  } | null = null;
  if (saisie.depenseId) {
    const { data, error } = await admin
      .from('depenses')
      .select('montant, date_depense, categorie, repartition_type, repartition_cible')
      .eq('id', saisie.depenseId)
      .eq('copropriete_id', saisie.coproprieteId)
      .maybeSingle();
    if (error) return { error: ECHEC };
    if (!data) return { error: ERREURS.DEPENSE_NOT_FOUND };
    ancienne = data;
  }

  // Le fonds de travaux est une épargne, pas une dépense : seule une ancienne saisie peut le garder.
  if (saisie.categorie === 'fonds_travaux_alur' && ancienne?.categorie !== 'fonds_travaux_alur') {
    return { error: 'Le fonds de travaux ne se saisit pas comme une dépense.' };
  }

  const cloture = await exerciceCloture(admin, saisie.coproprieteId, [
    saisie.date_depense, ...(ancienne ? [ancienne.date_depense] : []),
  ]);
  if (cloture) return { error: cloture };

  const memeCle = ancienne !== null
    && (ancienne.repartition_type ?? 'generale') === type
    && (ancienne.repartition_cible ?? null) === cible;

  if (type === 'groupe' && !memeCle) {
    const { data: addons, error } = await admin
      .from('copro_addons')
      .select('addon_key, status, current_period_end, cancel_at_period_end')
      .eq('copropriete_id', saisie.coproprieteId);
    if (error) return { error: ECHEC };
    if (!hasChargesSpecialesAddon(addons ?? [])) {
      return { error: 'Activez l’option Charges spéciales pour utiliser une répartition par bâtiment ou groupe.' };
    }
  }

  // Montant et clé inchangés : la répartition d'origine est conservée (les lots ont pu changer de main).
  let conserver = false;
  if (saisie.depenseId && ancienne && memeCle && Math.round(ancienne.montant * 100) === Math.round(montant * 100)) {
    const { data: rows, error } = await admin
      .from('repartitions_depenses')
      .select('depense_id, coproprietaire_id, montant_du')
      .eq('depense_id', saisie.depenseId);
    if (error) return { error: ECHEC };
    conserver = repartitionCouvre({ montant }, rows ?? []);
  }

  let repartition: { lot_id: string; coproprietaire_id: string; montant_du: number }[] | null = null;
  if (!conserver) {
    const { data: lots, error } = await admin
      .from('lots')
      .select('id, tantiemes, coproprietaire_id, batiment, groupes_repartition, tantiemes_groupes')
      .eq('copropriete_id', saisie.coproprieteId);
    if (error) return { error: 'Impossible de lire les lots : la dépense n’a pas été enregistrée.' };
    repartition = repartirDepenseParLot({ montant, repartition_type: type, repartition_cible: cible }, lots ?? [])
      .map(({ lot_id, coproprietaire_id, montant: part }) => ({ lot_id, coproprietaire_id, montant_du: part }));
  }

  const depense = {
    titre,
    categorie: saisie.categorie,
    montant,
    date_depense: saisie.date_depense,
    description: saisie.description?.trim() || null,
    repartition_type: type,
    repartition_cible: cible,
    ...(saisie.piece_jointe_url !== undefined ? { piece_jointe_url: saisie.piece_jointe_url } : {}),
  };

  const { data: id, error } = await admin.rpc('enregistrer_depense', {
    p_user_id: userId,
    p_copropriete_id: saisie.coproprieteId,
    p_depense_id: saisie.depenseId ?? null,
    p_depense: depense,
    p_repartition: repartition,
  });
  if (!error) return { id: id as string };
  if (!rpcAbsente(error)) return { error: messageErreur(error) };

  return ecrireSansTransaction(admin, userId, saisie, depense, repartition);
}

// Repli tant que la migration n'est pas appliquée : chaque échec est compensé.
async function ecrireSansTransaction(
  admin: Admin,
  userId: string,
  saisie: DepenseSaisie,
  depense: Record<string, unknown>,
  repartition: { lot_id: string; coproprietaire_id: string; montant_du: number }[] | null,
): Promise<{ error?: string; id?: string }> {
  const lignes = (depenseId: string) => (repartition ?? []).map((ligne) => ({
    ...ligne, depense_id: depenseId, paye: false, date_paiement: null,
  }));

  if (!saisie.depenseId) {
    const { data, error } = await admin
      .from('depenses')
      .insert({ ...depense, copropriete_id: saisie.coproprieteId, created_by: userId })
      .select('id')
      .single();
    if (error || !data) return { error: ECHEC };
    if (repartition?.length) {
      const { error: repartitionError } = await admin.from('repartitions_depenses').insert(lignes(data.id));
      if (repartitionError) {
        await admin.from('depenses').delete().eq('id', data.id);
        return { error: ECHEC };
      }
    }
    return { id: data.id };
  }

  if (repartition) {
    const { data: anciennes, error: readError } = await admin
      .from('repartitions_depenses').select('*').eq('depense_id', saisie.depenseId);
    if (readError) return { error: ECHEC };
    const { error: deleteError } = await admin
      .from('repartitions_depenses').delete().eq('depense_id', saisie.depenseId);
    if (deleteError) return { error: ECHEC };
    const { error: insertError } = repartition.length
      ? await admin.from('repartitions_depenses').insert(lignes(saisie.depenseId))
      : { error: null };
    const { error: updateError } = insertError
      ? { error: insertError }
      : await admin.from('depenses').update(depense).eq('id', saisie.depenseId);
    if (updateError) {
      await admin.from('repartitions_depenses').delete().eq('depense_id', saisie.depenseId);
      if (anciennes?.length) await admin.from('repartitions_depenses').insert(anciennes);
      return { error: ECHEC };
    }
    return { id: saisie.depenseId };
  }

  const { error } = await admin.from('depenses').update(depense).eq('id', saisie.depenseId);
  return error ? { error: ECHEC } : { id: saisie.depenseId };
}

export async function supprimerDepense(depenseId: string): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: depense } = await supabase
    .from('depenses')
    .select('copropriete_id, date_depense')
    .eq('id', depenseId)
    .maybeSingle();
  if (!depense) return { error: ERREURS.DEPENSE_NOT_FOUND };

  const acces = await verifierSyndic(depense.copropriete_id);
  if ('error' in acces) return acces;
  const { userId, admin } = acces;

  const cloture = await exerciceCloture(admin, depense.copropriete_id, [depense.date_depense]);
  if (cloture) return { error: cloture };

  const { error } = await admin.rpc('supprimer_depense', { p_user_id: userId, p_depense_id: depenseId });
  if (!error) return {};
  if (!rpcAbsente(error)) return { error: messageErreur(error) };

  const { error: repartitionError } = await admin.from('repartitions_depenses').delete().eq('depense_id', depenseId);
  if (repartitionError) return { error: 'La suppression a échoué. Réessayez.' };
  const { error: deleteError } = await admin.from('depenses').delete().eq('id', depenseId);
  return deleteError ? { error: 'La suppression a échoué. Réessayez.' } : {};
}
