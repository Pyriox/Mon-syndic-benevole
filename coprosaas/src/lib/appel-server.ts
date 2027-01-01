// ============================================================
// Contrôles communs aux routes « appels de fonds »
// Les écritures passent par des fonctions SQL réservées au service role :
// l'identité, la propriété et l'abonnement sont vérifiés ici.
// ============================================================
import 'server-only';

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSubscribed } from '@/lib/subscription';

export interface OwnedAppel {
  id: string;
  copropriete_id: string;
  titre: string;
  statut: string;
  montant_total: number;
  montant_fonds_travaux: number | null;
  date_echeance: string;
  description: string | null;
  type_appel: string | null;
}

const RPC_ERRORS: Record<string, [string, number]> = {
  APPEL_NOT_FOUND: ['Appel de fonds introuvable.', 404],
  APPEL_ACCESS_DENIED: ['Non autorisé', 403],
  INVALID_STATUS: ["Cette action est impossible pour le statut actuel de l'appel.", 409],
  INVALID_REPARTITION: ['Répartition invalide : vérifiez les lots, les tantièmes et les montants.', 422],
  APPEL_NOT_PAST: ["Seul un appel dont l'échéance est passée peut être enregistré comme réglé.", 422],
  DRAFT_HAS_FINANCIAL_HISTORY: ['Ce brouillon possède un historique financier : émettez-le ou contactez le support.', 409],
  LINES_EXIST: ['La répartition existe déjà. Actualisez la page.', 409],
  LIGNE_NOT_FOUND: ['Ligne introuvable.', 404],
  LIGNE_SANS_MONTANT: ['Cette ligne est soldée par un crédit : aucun paiement à enregistrer.', 409],
  INVALID_DATE: ['Date de paiement invalide (elle ne peut pas être dans le futur).', 400],
  INVALID_INPUT: ["Les informations de l'appel sont invalides.", 400],
  APPEL_EXERCICE_CLOTURE: ["L'exercice de cet appel est clôturé. Choisissez un autre exercice ou une autre échéance.", 409],
};

export function appelRpcError(error: { message: string }): NextResponse {
  const known = Object.entries(RPC_ERRORS).find(([code]) => error.message.includes(code));
  if (known) return NextResponse.json({ message: known[1][0] }, { status: known[1][1] });
  console.error('[appels-de-fonds] échec de la transaction:', error.message);
  return NextResponse.json({ message: 'Opération impossible. Réessayez ou contactez le support.' }, { status: 500 });
}

export async function requireAppelSyndic(appelId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { response: NextResponse.json({ message: 'Non autorisé' }, { status: 401 }) };

  const { data } = await supabase
    .from('appels_de_fonds')
    .select('*, coproprietes(nom, syndic_id, plan)')
    .eq('id', appelId)
    .single();
  if (!data) return { response: NextResponse.json({ message: 'Appel de fonds introuvable' }, { status: 404 }) };

  const copro = (Array.isArray(data.coproprietes) ? data.coproprietes[0] : data.coproprietes) as
    { nom: string; syndic_id: string; plan: string | null } | null;
  if (copro?.syndic_id !== user.id) {
    return { response: NextResponse.json({ message: 'Non autorisé' }, { status: 403 }) };
  }
  if (!isSubscribed(copro.plan)) {
    return { response: NextResponse.json({ message: 'Abonnement requis pour gérer les appels de fonds' }, { status: 403 }) };
  }

  return { user, supabase, admin: createAdminClient(), appel: data as unknown as OwnedAppel, coproprieteNom: copro.nom };
}

export async function fetchRepartitionLots(admin: ReturnType<typeof createAdminClient>, coproprieteId: string) {
  const { data, error } = await admin
    .from('lots')
    .select('id, tantiemes, coproprietaire_id, batiment, groupes_repartition, tantiemes_groupes')
    .eq('copropriete_id', coproprieteId);
  if (error) throw new Error(`Lecture des lots impossible : ${error.message}`);
  return data ?? [];
}
