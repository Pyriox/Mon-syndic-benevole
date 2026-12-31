// ============================================================
// Route : POST /api/ag/[agId]/terminer
// Clôture l'AG, archive le procès-verbal et prévient le syndic.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';
import { agRpcError, loadAgContext, requireAgSyndic } from '@/lib/ag-server';
import { archiveAgDocument } from '@/lib/ag-emails-send';
import { logEventForEmail } from '@/lib/user-event-log';
import { buildAGTermineeEmail, buildAGTermineeSubject } from '@/lib/emails/syndic-notifications';
import { trackResendSendResult } from '@/lib/email-delivery';
import { getCanonicalSiteUrl } from '@/lib/site-url';
import { pushNotification } from '@/lib/notification-center';

export const maxDuration = 60;

const resend = new Resend(process.env.RESEND_API_KEY);
const FROM = `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'noreply@mon-syndic-benevole.fr'}>`;

export async function POST(_req: NextRequest, { params }: { params: Promise<{ agId: string }> }) {
  const { agId } = await params;
  const access = await requireAgSyndic(agId, { abonnement: false });
  if ('response' in access) return access.response;
  const { user, admin, context } = access;
  const { ag, copro } = context;

  const { error } = await admin.rpc('ag_cloturer', { p_ag_id: agId, p_user_id: user.id });
  if (error) return agRpcError(error);

  let pvArchive = true;
  try {
    const closed = await loadAgContext(admin, agId);
    if (closed) await archiveAgDocument(admin, closed, 'pv');
  } catch (archiveError) {
    pvArchive = false;
    console.error('[ag/terminer] archivage du PV :', archiveError);
  }

  if (user.email) {
    await logEventForEmail({
      email: user.email,
      eventType: 'ag_status_changed',
      label: 'Statut AG modifié : en_cours → terminee',
      coproprieteId: ag.copropriete_id,
      metadata: { agId, coproId: ag.copropriete_id, oldStatus: 'en_cours', newStatus: 'terminee' },
    });
  }

  // Alerte de révision seulement s'il existe déjà des appels de fonds cette année.
  const revision = context.resolutions.some((r) =>
    (r.type_resolution === 'revision_budget' || r.type_resolution === 'revision_fonds_travaux') && r.statut === 'approuvee');
  if (revision) {
    const year = new Date(ag.date_ag).getFullYear();
    const { count } = await admin
      .from('appels_de_fonds')
      .select('id', { count: 'exact', head: true })
      .eq('copropriete_id', ag.copropriete_id)
      .in('statut', ['publie', 'confirme'])
      .gte('created_at', `${year}-01-01T00:00:00.000Z`)
      .lt('created_at', `${year + 1}-01-01T00:00:00.000Z`);
    if ((count ?? 0) > 0) {
      await pushNotification({
        userId: user.id,
        coproprieteId: ag.copropriete_id,
        type: 'revision_budget_alerte',
        severity: 'warning',
        title: 'Révision votée — ajustez vos appels de fonds',
        body: `Une révision budgétaire a été votée en AG du ${new Date(ag.date_ag).toLocaleDateString('fr-FR')}. Vérifiez et ajustez vos prochains appels de fonds.`,
        href: '/appels-de-fonds',
        actionLabel: 'Voir les appels',
        metadata: { agId, agDate: ag.date_ag },
      });
    }
  }

  const { data: profile } = await admin.from('profiles').select('email, full_name, prenom').eq('id', user.id).maybeSingle();
  if (profile?.email) {
    const siteUrl = getCanonicalSiteUrl();
    const subject = buildAGTermineeSubject(copro.nom);
    await resend.emails
      .send({
        from: FROM,
        to: profile.email,
        subject,
        html: buildAGTermineeEmail({
          syndicPrenom: profile.prenom?.trim() || (profile.full_name ?? '').split(' ')[0] || 'Syndic',
          coproprieteNom: copro.nom,
          dateAG: ag.date_ag,
          appelsDeGondsUrl: `${siteUrl}/appels-de-fonds`,
          agUrl: `${siteUrl}/assemblees/${agId}`,
        }),
      })
      .then((result) => trackResendSendResult(result, {
        templateKey: 'ag_ended_syndic_notification',
        recipientEmail: profile.email as string,
        recipientUserId: user.id,
        subject,
        legalEventType: 'ag_ended_syndic_notification',
        legalReference: agId,
        payload: { coproprieteNom: copro.nom },
      }))
      .catch((sendError) => console.error('[ag/terminer] e-mail syndic :', sendError));
  }

  return NextResponse.json({
    ok: true,
    message: pvArchive ? 'Assemblée clôturée.' : "Assemblée clôturée, mais le PV n'a pas pu être archivé. Il le sera à l'envoi.",
  });
}
