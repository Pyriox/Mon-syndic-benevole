// ============================================================
// Route : POST /api/appels-de-fonds/[appelId]/publier
// 1. Calcule la répartition depuis les lots
// 2. En une transaction : lignes, soldes, statut « publié »
// 3. Envoie les avis si l'échéance est à moins de 30 jours ;
//    sinon le cron quotidien s'en charge (J-30).
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';
import { appelRpcError, fetchRepartitionLots, requireAppelSyndic } from '@/lib/appel-server';
import { computeAppelLignes } from '@/lib/appel-repartition';
import { sendAppelEmails } from '@/lib/appel-emails-send';
import { buildMilestoneAppelPublieSubject, buildMilestoneAppelPublieEmail } from '@/lib/emails/syndic-notifications';
import { pushNotification } from '@/lib/notification-center';
import { logEventForEmail } from '@/lib/user-event-log';
import { getParisDateInputValue } from '@/lib/utils';

export const maxDuration = 60;

const resend = new Resend(process.env.RESEND_API_KEY);
const FROM = `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'noreply@mon-syndic-benevole.fr'}>`;

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ appelId: string }> }
) {
  const { appelId } = await params;
  const context = await requireAppelSyndic(appelId);
  if ('response' in context) return context.response;
  const { user, admin, appel, coproprieteNom } = context;

  if (appel.statut !== 'brouillon') {
    return NextResponse.json({ message: 'Seuls les appels en brouillon peuvent être émis.' }, { status: 409 });
  }

  const lots = await fetchRepartitionLots(admin, appel.copropriete_id);
  const repartition = computeAppelLignes(appel, lots);
  if ('error' in repartition) return NextResponse.json({ message: repartition.error }, { status: 422 });
  const sansProprietaire = lots.filter((lot) => !lot.coproprietaire_id).length;
  const alerteLots = sansProprietaire > 0
    ? ` Attention : ${sansProprietaire} lot(s) sans copropriétaire, leur quote-part a été répartie sur les autres.`
    : '';

  const { data: publication, error } = await admin.rpc('publier_appel', {
    p_appel_id: appelId,
    p_user_id: user.id,
    p_lignes: repartition.lignes,
  });
  if (error) return appelRpcError(error);
  const report = (publication as { report?: boolean } | null)?.report === true;

  const today = getParisDateInputValue(new Date().toISOString());
  const daysUntilEcheance = Math.round((Date.parse(appel.date_echeance.slice(0, 10)) - Date.parse(today)) / 86_400_000);
  const promptEmailSend = daysUntilEcheance === 30;
  const sendImmediately = daysUntilEcheance < 30;

  // Résoudre automatiquement l'alerte de révision budgétaire si elle existe
  await admin
    .from('app_notifications')
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq('user_id', user.id)
    .eq('copropriete_id', appel.copropriete_id)
    .eq('type', 'revision_budget_alerte')
    .eq('is_read', false);

  if (user.email) {
    await logEventForEmail({
      email: user.email,
      eventType: 'appel_fonds_status_changed',
      label: `Statut appel de fonds modifié : brouillon → publie (${appel.titre})`,
      coproprieteId: appel.copropriete_id,
      metadata: { appelId, oldStatus: 'brouillon', newStatus: 'publie', sendImmediately },
    });

    // ── Milestone : premier appel de fonds publié ─────────────────────────────
    try {
      const { count: totalPublished } = await admin
        .from('appels_de_fonds')
        .select('id', { count: 'exact', head: true })
        .eq('copropriete_id', appel.copropriete_id)
        .in('statut', ['publie', 'confirme']);

      if (totalPublished === 1) {
        const { count: alreadySent } = await admin
          .from('user_events')
          .select('id', { count: 'exact', head: true })
          .eq('user_email', user.email)
          .eq('event_type', 'milestone_premier_appel_publie')
          .eq('copropriete_id', appel.copropriete_id);

        if (!alreadySent) {
          await resend.emails.send({
            from: FROM,
            to: user.email,
            subject: buildMilestoneAppelPublieSubject(coproprieteNom),
            html: buildMilestoneAppelPublieEmail({
              syndicPrenom: ((user.user_metadata?.prenom as string | undefined)?.trim()) ||
                (user.user_metadata?.full_name as string | undefined ?? '').split(' ')[0] || '',
              coproprieteNom,
              appelTitre: appel.titre,
              dashboardUrl: `${process.env.NEXT_PUBLIC_SITE_URL ?? ''}/dashboard`,
            }),
          });
          await logEventForEmail({
            email: user.email,
            eventType: 'milestone_premier_appel_publie',
            label: `Milestone : premier appel de fonds publié (${appel.titre})`,
            coproprieteId: appel.copropriete_id,
            metadata: { appelId },
          });
        }
      }
    } catch (milestoneError) {
      console.error('[appels-de-fonds/publier] e-mail de jalon non envoyé :', milestoneError);
    }
  }

  if (promptEmailSend) {
    return NextResponse.json({
      message: `Appel publié · L'échéance est dans 30 jours. Voulez-vous envoyer l'avis par e-mail aux copropriétaires maintenant ?${alerteLots}`,
      sent: 0,
      promptEmailSend: true,
    });
  }

  if (!sendImmediately) {
    return NextResponse.json({
      message: `Appel publié · L'avis sera envoyé automatiquement 30 jours avant l'échéance.${alerteLots}`,
      sent: 0,
      deferred: true,
    });
  }

  let sent = 0;
  let failed = 0;
  try {
    ({ sent, failed } = await sendAppelEmails({
      admin,
      appel: { ...appel, id: appelId },
      coproprieteNom,
      type: 'avis',
      payload: { type: 'publish_immediate' },
    }));
  } catch (emailError) {
    console.error('[appels-de-fonds/publier] envoi des avis impossible :', emailError);
    return NextResponse.json({ message: `Appel publié, mais les avis n'ont pas pu être envoyés. Utilisez « Envoyer ».${alerteLots}`, sent: 0 });
  }

  if (sent > 0) {
    await admin.from('appels_de_fonds').update({ emailed_at: new Date().toISOString() }).eq('id', appelId);
    await pushNotification({
      userId: user.id,
      coproprieteId: appel.copropriete_id,
      type: 'appel_fonds',
      severity: 'info',
      title: 'Appel publie et avis envoyes',
      body: `${sent} avis envoye(s) par e-mail`,
      href: '/appels-de-fonds',
      actionLabel: 'Ouvrir',
      metadata: { appelId, sent },
    });
  }

  const failures = failed > 0 ? ` ${failed} échec(s) d'envoi.` : '';
  return NextResponse.json({
    message: `Appel publié · ${sent} avis envoyé(s) par e-mail.${failures}${report ? ' Report de solde antérieur appliqué.' : ''}${alerteLots}`,
    sent,
  });
}
