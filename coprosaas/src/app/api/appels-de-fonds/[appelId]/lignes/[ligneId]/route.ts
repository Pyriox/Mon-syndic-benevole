// ============================================================
// Route : PATCH /api/appels-de-fonds/[appelId]/lignes/[ligneId]
// Enregistre ou annule le paiement d'une ligne (avec le solde).
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { appelRpcError, requireAppelSyndic } from '@/lib/appel-server';
import { getParisDateInputValue } from '@/lib/utils';

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ appelId: string; ligneId: string }> }
) {
  const { appelId, ligneId } = await params;
  const body = await request.json().catch(() => null) as { paye?: unknown; datePaiement?: unknown } | null;
  if (typeof body?.paye !== 'boolean') return NextResponse.json({ message: 'Requête invalide.' }, { status: 400 });

  let date: string | null = null;
  if (body.paye) {
    date = typeof body.datePaiement === 'string' && body.datePaiement
      ? body.datePaiement
      : getParisDateInputValue(new Date().toISOString());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toJSON()?.slice(0, 10) !== date) {
      return NextResponse.json({ message: 'Date de paiement invalide.' }, { status: 400 });
    }
  }

  const context = await requireAppelSyndic(appelId);
  if ('response' in context) return context.response;

  const { data, error } = await context.admin.rpc('marquer_ligne_appel', {
    p_appel_id: appelId,
    p_ligne_id: ligneId,
    p_user_id: context.user.id,
    p_paye: body.paye,
    p_date: date,
  });
  if (error) return appelRpcError(error);

  const result = data as { changed: boolean; paye: boolean; date_paiement: string | null };
  return NextResponse.json({ changed: result.changed, paye: result.paye, datePaiement: result.date_paiement });
}
