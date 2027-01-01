// DELETE /api/coproprietaires/[coproprietaireId]
// Suppression côté serveur : refusée tant que la fiche porte un solde ou des appels
// de fonds, ou si ses documents personnels risquent de devenir publics.
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { revalidateCoproFinance } from '@/lib/actions/revalidate-copro-finance';
import { revokeOrphanInvitations } from '@/lib/invitations-server';
import { libelleSolde, sensDuSolde } from '@/lib/balance';
import { isUuid } from '@/lib/api-body';

const soldeError = (solde: number) =>
  `Suppression impossible : le solde n’est pas nul (${libelleSolde(solde)}). Enregistrez le paiement, le remboursement ou un ajustement motivé, puis recommencez.`;
const HISTORY_ERROR = 'Suppression impossible : ce copropriétaire figure dans des appels de fonds ou un historique à conserver. Retirez-lui ses lots depuis « Modifier » ; sa fiche reste consultable.';
const DOCUMENTS_ERROR = 'Suppression impossible : ce copropriétaire a des documents personnels. Supprimez-les d’abord depuis Documents, sinon ils deviendraient visibles par tous.';
const GENERIC_ERROR = 'La suppression a échoué. Aucune donnée n’a été modifiée, réessayez.';

const conflict = (error: string) => NextResponse.json({ error }, { status: 409 });

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ coproprietaireId: string }> },
) {
  const { coproprietaireId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Non autorisé' }, { status: 401 });
  if (!isUuid(coproprietaireId)) return NextResponse.json({ error: 'Copropriétaire introuvable' }, { status: 404 });

  const admin = createAdminClient();
  const { data: fiche, error: ficheError } = await admin
    .from('coproprietaires')
    .select('id, copropriete_id, email, solde, coproprietes(syndic_id)')
    .eq('id', coproprietaireId)
    .maybeSingle();
  if (ficheError) return NextResponse.json({ error: GENERIC_ERROR }, { status: 500 });

  const relation = fiche?.coproprietes as unknown as { syndic_id: string } | { syndic_id: string }[] | null | undefined;
  const syndicId = (Array.isArray(relation) ? relation[0] : relation)?.syndic_id;
  if (!fiche || syndicId !== user.id) {
    return NextResponse.json({ error: 'Copropriétaire introuvable' }, { status: 404 });
  }

  const solde = Number(fiche.solde ?? 0);
  if (sensDuSolde(solde) !== 'solde') return conflict(soldeError(solde));

  const appels = await admin
    .from('lignes_appels_de_fonds')
    .select('id, appels_de_fonds!inner(statut)', { count: 'exact', head: true })
    .eq('coproprietaire_id', coproprietaireId)
    .neq('appels_de_fonds.statut', 'brouillon');
  if (appels.error) return NextResponse.json({ error: GENERIC_ERROR }, { status: 500 });
  if (appels.count) return conflict(HISTORY_ERROR);

  const { error: rpcError } = await admin.rpc('supprimer_coproprietaire', { p_coproprietaire_id: coproprietaireId });
  let failure: { code?: string; message?: string } | null = rpcError;

  // PGRST202 : migration 20270113 pas encore appliquée
  if (rpcError?.code === 'PGRST202') {
    const documents = await admin.from('documents').select('id', { count: 'exact', head: true }).eq('coproprietaire_id', coproprietaireId);
    if (documents.error) return NextResponse.json({ error: GENERIC_ERROR }, { status: 500 });
    if (documents.count) return conflict(DOCUMENTS_ERROR);
    failure = await deleteWithoutRpc(admin, coproprietaireId);
  }

  if (failure) {
    console.error('[coproprietaires/delete]', failure.message);
    if (failure.message?.includes('SOLDE_NON_NUL')) return conflict('Suppression impossible : le solde vient de changer. Actualisez la page.');
    if (failure.message?.includes('DOCUMENTS_PERSONNELS')) return conflict(DOCUMENTS_ERROR);
    if (failure.code === '23503') return conflict(HISTORY_ERROR);
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 500 });
  }

  if (fiche.email) {
    await revokeOrphanInvitations(admin, fiche.copropriete_id, fiche.email)
      .catch((err) => console.error('[coproprietaires/delete] invitations', err));
  }
  await revalidateCoproFinance(fiche.copropriete_id);
  return NextResponse.json({ success: true });
}

/** Libère les lots puis supprime la fiche ; les lots sont réattribués si la suppression échoue. */
async function deleteWithoutRpc(admin: ReturnType<typeof createAdminClient>, id: string) {
  const { data: freed, error: lotsError } = await admin
    .from('lots')
    .update({ coproprietaire_id: null })
    .eq('coproprietaire_id', id)
    .select('id');
  if (lotsError) return lotsError;

  const { data: deleted, error } = await admin.from('coproprietaires').delete().eq('id', id).select('id');
  if (!error && deleted?.length) return null;

  if (freed?.length) {
    await admin.from('lots').update({ coproprietaire_id: id }).in('id', freed.map((lot) => lot.id));
  }
  return error ?? { code: '', message: 'Aucune ligne supprimée' };
}
