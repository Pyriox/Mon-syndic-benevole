// ============================================================
// Route : DELETE /api/appels-de-fonds/[appelId]
// - Supprime définitivement les brouillons
// - Annule (tracé) les appels déjà émis et retire la dette restante
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { appelRpcError, requireAppelSyndic } from '@/lib/appel-server';
import { logEventForEmail } from '@/lib/user-event-log';

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ appelId: string }> }
) {
  const { appelId } = await params;
  const context = await requireAppelSyndic(appelId);
  if ('response' in context) return context.response;
  const { user, admin, appel } = context;

  if (appel.statut === 'annulee') {
    return NextResponse.json({ message: 'Cet appel est déjà annulé.' }, { status: 409 });
  }

  const { data, error } = await admin.rpc('annuler_appel', { p_appel_id: appelId, p_user_id: user.id });
  if (error) return appelRpcError(error);
  const deleted = (data as { action?: string } | null)?.action === 'deleted';

  if (user.email) {
    await logEventForEmail({
      email: user.email,
      eventType: deleted ? 'appel_fonds_deleted' : 'appel_fonds_status_changed',
      label: deleted
        ? `Appel de fonds supprimé : ${appel.titre}`
        : `Statut appel de fonds modifié : ${appel.statut} → annulee (${appel.titre})`,
      coproprieteId: appel.copropriete_id,
      severity: 'warning',
      metadata: deleted
        ? { appelId, previousStatus: appel.statut }
        : { appelId, oldStatus: appel.statut, newStatus: 'annulee' },
    });
  }

  return NextResponse.json({ message: deleted ? 'Appel de fonds supprimé.' : 'Appel de fonds annulé (historique conservé).' });
}
