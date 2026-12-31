// ============================================================
// Route : POST /api/appels-de-fonds/[appelId]/envoyer
// Envoie (ou renvoie) l'avis aux copropriétaires qui n'ont pas payé.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { requireAppelSyndic } from '@/lib/appel-server';
import { sendAppelEmails } from '@/lib/appel-emails-send';
import { pushNotification } from '@/lib/notification-center';

export const maxDuration = 60;

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ appelId: string }> }
) {
  const { appelId } = await params;
  const context = await requireAppelSyndic(appelId);
  if ('response' in context) return context.response;
  const { user, admin, appel, coproprieteNom } = context;

  if (appel.statut === 'annulee') {
    return NextResponse.json({ message: "Cet appel est annulé. Aucun envoi n'est possible." }, { status: 409 });
  }
  if (appel.statut === 'brouillon') {
    return NextResponse.json({ message: 'Cet appel est en brouillon. Émettez-le avant envoi.' }, { status: 409 });
  }

  const { count } = await admin
    .from('lignes_appels_de_fonds')
    .select('id', { count: 'exact', head: true })
    .eq('appel_de_fonds_id', appelId);
  if (!count) {
    return NextResponse.json({
      message: 'Aucune répartition générée pour cet appel. Cliquez sur « Détail » puis « Régénérer ».',
    }, { status: 422 });
  }

  const { sent, failed, errors, unpaid, withoutEmail, suppressed } = await sendAppelEmails({
    admin,
    appel: { ...appel, id: appelId },
    coproprieteNom,
    type: 'avis',
    payload: { type: 'manual_send' },
  });

  if (unpaid === 0) {
    return NextResponse.json({ message: 'Tous les copropriétaires ont déjà réglé cet appel.', sent: 0 });
  }

  const ignored = [
    withoutEmail > 0 ? `${withoutEmail} sans adresse e-mail` : '',
    suppressed > 0 ? `${suppressed} adresse(s) bloquée(s) après rejet` : '',
  ].filter(Boolean).join(', ');

  if (sent === 0 && failed === 0) {
    return NextResponse.json({ message: `Aucun e-mail envoyé : ${ignored || 'aucun destinataire'}.`, sent: 0 }, { status: 422 });
  }

  if (sent > 0) {
    await admin.from('appels_de_fonds').update({ emailed_at: new Date().toISOString() }).eq('id', appelId);
    await pushNotification({
      userId: user.id,
      coproprieteId: appel.copropriete_id,
      type: 'appel_fonds',
      severity: 'info',
      title: "Avis d'appel de fonds envoyes",
      body: `${sent} avis envoye(s) par e-mail`,
      href: '/appels-de-fonds',
      actionLabel: 'Ouvrir',
      metadata: { appelId, sent, failed },
    });
  }

  const suffix = ignored ? ` Non contacté(s) : ${ignored}.` : '';
  return NextResponse.json({
    message: errors.length
      ? `${sent} e-mail(s) envoyé(s), ${failed} échec(s) : ${errors.join('; ')}.${suffix}`
      : `${sent} e-mail(s) envoyé(s) avec succès.${suffix}`,
    sent,
  }, { status: sent === 0 ? 502 : 200 });
}
