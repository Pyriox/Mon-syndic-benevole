// ============================================================
// Route : POST /api/ag/[agId]/envoyer-pv
// Archive le procès-verbal et l'envoie en pièce jointe.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { requireAgSyndic } from '@/lib/ag-server';
import { archiveAgDocument, resumeEnvoi, sendAgEmails } from '@/lib/ag-emails-send';
import { pushNotification } from '@/lib/notification-center';
import { logEventForEmail } from '@/lib/user-event-log';

export const maxDuration = 60;

export async function POST(_req: NextRequest, { params }: { params: Promise<{ agId: string }> }) {
  const { agId } = await params;
  const access = await requireAgSyndic(agId);
  if ('response' in access) return access.response;
  const { user, admin, context } = access;
  const { ag } = context;

  if (ag.statut !== 'terminee') {
    return NextResponse.json({ message: 'Le PV ne peut être envoyé que pour une AG terminée.' }, { status: 409 });
  }

  let archive = ' Le PDF est archivé dans Documents.';
  try {
    await archiveAgDocument(admin, context, 'pv');
  } catch (error) {
    console.error('[ag/envoyer-pv] archivage :', error);
    archive = " Attention : l'archivage dans Documents a échoué.";
  }

  const result = await sendAgEmails(admin, context, 'pv');
  if (result.sent > 0) {
    await admin.from('assemblees_generales').update({ pv_envoye_le: new Date().toISOString() }).eq('id', agId);
    if (user.email) {
      await logEventForEmail({
        email: user.email,
        userId: user.id,
        eventType: 'ag_pv_envoye',
        label: `PV AG envoyé — ${ag.titre}`,
        coproprieteId: ag.copropriete_id,
        metadata: { agId, sent: result.sent },
      });
    }
    await pushNotification({
      userId: user.id,
      coproprieteId: ag.copropriete_id,
      type: 'ag',
      severity: 'info',
      title: 'PV AG envoyé',
      body: `${result.sent} PV envoyé(s) par e-mail`,
      href: '/assemblees',
      actionLabel: 'Ouvrir',
      metadata: { agId, sent: result.sent, failed: result.failed },
    });
  }

  return NextResponse.json({
    message: resumeEnvoi(result, 'PV') + archive,
    sent: result.sent,
    failed: result.failed,
    errors: result.errors,
  }, { status: result.sent === 0 ? 422 : 200 });
}
