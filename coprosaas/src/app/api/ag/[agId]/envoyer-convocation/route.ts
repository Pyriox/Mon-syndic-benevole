// ============================================================
// Route : POST /api/ag/[agId]/envoyer-convocation
// Envoie la convocation (PDF joint) et l'archive. Un délai inférieur à
// 21 jours demande une confirmation explicite.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { requireAgSyndic } from '@/lib/ag-server';
import { archiveAgDocument, resumeEnvoi, sendAgEmails } from '@/lib/ag-emails-send';
import { DELAI_CONVOCATION_JOURS, joursAvantAg, joursFrancsAvantAg } from '@/lib/ag-votes';
import { pushNotification } from '@/lib/notification-center';
import { getParisDateInputValue } from '@/lib/utils';

export const maxDuration = 60;

export async function POST(request: NextRequest, { params }: { params: Promise<{ agId: string }> }) {
  const { agId } = await params;
  const body = await request.json().catch(() => null) as { confirmerDelaiCourt?: unknown } | null;

  const access = await requireAgSyndic(agId);
  if ('response' in access) return access.response;
  const { user, admin, context } = access;
  const { ag, resolutions, membres } = context;

  if (ag.statut !== 'planifiee') {
    return NextResponse.json({ message: 'La convocation ne peut être envoyée que pour une AG planifiée.' }, { status: 409 });
  }
  if (resolutions.length === 0) {
    return NextResponse.json({ message: "L'ordre du jour est vide : ajoutez au moins une résolution." }, { status: 422 });
  }
  if (membres.length === 0) {
    return NextResponse.json({ message: 'Aucun copropriétaire à convoquer.' }, { status: 422 });
  }

  const jours = joursAvantAg(getParisDateInputValue(ag.date_ag), getParisDateInputValue(new Date().toISOString()));
  if (jours < 0) return NextResponse.json({ message: "La date de l'assemblée est passée." }, { status: 409 });
  const joursFrancs = joursFrancsAvantAg(getParisDateInputValue(ag.date_ag), getParisDateInputValue(new Date().toISOString()));
  if (joursFrancs < DELAI_CONVOCATION_JOURS && body?.confirmerDelaiCourt !== true) {
    return NextResponse.json({
      message: `Il reste ${Math.max(joursFrancs, 0)} jour(s) franc(s) avant l'assemblée, moins que le délai légal de ${DELAI_CONVOCATION_JOURS} jours francs. Hors urgence, les décisions pourront être annulées.`,
      delaiCourt: true,
    }, { status: 409 });
  }

  let archive = '';
  try {
    await archiveAgDocument(admin, context, 'convocation');
  } catch (error) {
    console.error('[ag/envoyer-convocation] archivage :', error);
    archive = " Attention : la convocation n'a pas pu être archivée dans Documents.";
  }

  const result = await sendAgEmails(admin, context, 'convocation');
  if (result.sent > 0) {
    await admin.from('assemblees_generales').update({ convocation_envoyee_le: new Date().toISOString() }).eq('id', agId);
    await pushNotification({
      userId: user.id,
      coproprieteId: ag.copropriete_id,
      type: 'ag',
      severity: 'info',
      title: 'Convocations AG envoyées',
      body: `${result.sent} convocation(s) envoyée(s) par e-mail`,
      href: '/assemblees',
      actionLabel: 'Ouvrir',
      metadata: { agId, sent: result.sent, failed: result.failed },
    });
  }

  return NextResponse.json({
    message: resumeEnvoi(result, 'convocation(s)') + archive,
    sent: result.sent,
    failed: result.failed,
    errors: result.errors,
  }, { status: result.sent === 0 ? 422 : 200 });
}
