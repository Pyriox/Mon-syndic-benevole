// ============================================================
// Route : POST /api/appels-de-fonds/[appelId]/regenerer
// Recrée la répartition d'un appel émis qui n'a plus de lignes.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { appelRpcError, fetchRepartitionLots, requireAppelSyndic } from '@/lib/appel-server';
import { computeAppelLignes } from '@/lib/appel-repartition';

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ appelId: string }> }
) {
  const { appelId } = await params;
  const context = await requireAppelSyndic(appelId);
  if ('response' in context) return context.response;
  const { user, admin, appel } = context;

  if (appel.statut !== 'publie' && appel.statut !== 'confirme') {
    return NextResponse.json({ message: 'Seul un appel émis peut être réparti à nouveau.' }, { status: 409 });
  }

  const repartition = computeAppelLignes(appel, await fetchRepartitionLots(admin, appel.copropriete_id));
  if ('error' in repartition) return NextResponse.json({ message: repartition.error }, { status: 422 });

  const { error } = await admin.rpc('regenerer_appel', {
    p_appel_id: appelId,
    p_user_id: user.id,
    p_lignes: repartition.lignes,
  });
  if (error) return appelRpcError(error);

  return NextResponse.json({ message: 'Répartition recalculée.' });
}
