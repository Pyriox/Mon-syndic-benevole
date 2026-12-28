import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { scheduleAccountDeletion } from '@/lib/delete-account';
import { trackResendSendResult } from '@/lib/email-delivery';
import { ACCOUNT_DELETION_SUBJECT, buildAccountDeletionEmail } from '@/lib/emails/account-deletion';
import { formatDateFR } from '@/lib/emails/base';
import { pushAdminAlert } from '@/lib/notification-center';
import { getCanonicalSiteUrl } from '@/lib/site-url';
import { logEventForEmail } from '@/lib/user-event-log';

const CONFIRM_TEXT = 'SUPPRIMER MON COMPTE';

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Non autorisé' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  if (body?.confirmText !== CONFIRM_TEXT) {
    return NextResponse.json({ error: 'Texte de confirmation incorrect.' }, { status: 400 });
  }
  if (!body?.password || typeof body.password !== 'string') {
    return NextResponse.json({ error: 'Mot de passe requis.' }, { status: 400 });
  }

  const { error: passwordError } = await supabase.auth.signInWithPassword({
    email: user.email ?? '',
    password: body.password,
  });
  if (passwordError) {
    return NextResponse.json({ error: 'Mot de passe incorrect.' }, { status: 401 });
  }

  const admin = createAdminClient();
  const result = await scheduleAccountDeletion(admin, user.id);

  if (!result.ok) {
    console.error('[delete-account] Échec', user.id, result.error);
    await pushAdminAlert({
      title: 'Suppression de compte en échec',
      body: `${user.email} : ${result.error}`,
      href: `/admin/utilisateurs/${user.id}`,
      severity: 'warning',
      metadata: { userId: user.id },
    });
    return NextResponse.json(
      { error: 'La suppression du compte a échoué. Contactez le support.' },
      { status: 500 },
    );
  }

  const scheduledFor = result.pending.scheduled_for;
  if (user.email) {
    await logEventForEmail({
      email: user.email,
      userId: user.id,
      eventType: 'account_deletion_requested',
      label: `Suppression du compte demandée — définitive le ${formatDateFR(scheduledFor)}`,
      severity: 'warning',
    });
    await sendConfirmation(user.id, user.email, scheduledFor);
  }

  // Ferme toutes les sessions : la prochaine connexion mène à l'écran de réactivation.
  await supabase.auth.signOut();

  return NextResponse.json({ success: true, scheduledFor });
}

/** L'e-mail ne conditionne pas la demande : un échec d'envoi est seulement journalisé. */
async function sendConfirmation(userId: string, email: string, scheduledFor: string) {
  try {
    const resend = new Resend(process.env.RESEND_API_KEY);
    const result = await resend.emails.send({
      from: `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'noreply@mon-syndic-benevole.fr'}>`,
      to: email,
      subject: ACCOUNT_DELETION_SUBJECT,
      html: buildAccountDeletionEmail({
        dateLabel: formatDateFR(scheduledFor),
        loginUrl: `${getCanonicalSiteUrl()}/login`,
      }),
    });
    await trackResendSendResult(result, {
      templateKey: 'account_deletion_scheduled',
      recipientEmail: email,
      recipientUserId: userId,
      subject: ACCOUNT_DELETION_SUBJECT,
      legalEventType: 'account_deletion_scheduled',
      legalReference: userId,
    });
  } catch (error) {
    console.error('[delete-account] E-mail de confirmation non envoyé', userId, error);
  }
}
