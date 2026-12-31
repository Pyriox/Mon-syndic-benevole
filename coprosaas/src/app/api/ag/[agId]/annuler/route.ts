// ============================================================
// Route : POST /api/ag/[agId]/annuler
// Annule une AG planifiée ou en cours et prévient les copropriétaires
// déjà convoqués.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { agRpcError, requireAgSyndic } from '@/lib/ag-server';
import { resumeEnvoi, sendAgEmails } from '@/lib/ag-emails-send';
import { logEventForEmail } from '@/lib/user-event-log';

export const maxDuration = 60;

export async function POST(_req: NextRequest, { params }: { params: Promise<{ agId: string }> }) {
  const { agId } = await params;
  const access = await requireAgSyndic(agId, { abonnement: false });
  if ('response' in access) return access.response;
  const { user, admin, context } = access;
  const { ag } = context;

  const { data: previous, error } = await admin.rpc('ag_annuler', { p_ag_id: agId, p_user_id: user.id });
  if (error) return agRpcError(error);

  let message = 'AG annulée (historique conservé).';
  if (ag.convocation_envoyee_le || ag.convocation_recommandee_le) {
    try {
      const result = await sendAgEmails(admin, context, 'annulation');
      message += ` ${resumeEnvoi(result, "avis d'annulation")}`;
    } catch (sendError) {
      console.error('[ag/annuler] avis non envoyés :', sendError);
      message += " Les avis d'annulation n'ont pas pu être envoyés : prévenez les copropriétaires.";
    }
  }

  if (user.email) {
    await logEventForEmail({
      email: user.email,
      eventType: 'ag_status_changed',
      label: `Statut AG modifié : ${previous} → annulee (${ag.titre})`,
      severity: 'warning',
      coproprieteId: ag.copropriete_id,
      metadata: { agId, oldStatus: previous, newStatus: 'annulee' },
    });
  }

  return NextResponse.json({ message });
}
