// Actions qui envoient un e-mail au compte visé : bienvenue, confirmation, mot de passe.
import { NextResponse } from 'next/server';
import { findAdminAuthUserByEmail } from '@/lib/admin-auth-users';
import { logAdminAction } from '@/lib/user-event-log';
import { fail, type ActionContext, type AdminClient, type Requester } from './shared';

const BULK_SEND_PAUSE_MS = 500;
export const BULK_CONFIRMATION_LIMIT = 25;

async function loadEmailTools() {
  const { trackResendSendResult } = await import('@/lib/email-delivery');
  const { Resend } = await import('resend');
  const { getCanonicalSiteUrl } = await import('@/lib/site-url');
  return {
    resend: new Resend(process.env.RESEND_API_KEY),
    from: `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'noreply@mon-syndic-benevole.fr'}>`,
    siteUrl: getCanonicalSiteUrl(),
    trackResendSendResult,
  };
}

// Renvoyer l'e-mail de bienvenue (réinitialise l'état idempotent puis renvoie)
export async function resendWelcome({ admin, requester, email, userId }: ActionContext) {
  if (!email || !userId) return fail('email et userId requis', 400);
  const normalizedEmail = email.toLowerCase();

  // Récupérer les métadonnées pour le prénom, et s'assurer que l'adresse correspond bien au compte ciblé
  const { data: authUserData } = await admin.auth.admin.getUserById(userId);
  if (authUserData?.user?.email?.toLowerCase() !== normalizedEmail) {
    return fail('L’e-mail ne correspond pas au compte ciblé', 400);
  }

  // Supprimer les enregistrements d'idempotence pour autoriser le renvoi
  await Promise.all([
    admin
      .from('email_deliveries')
      .delete()
      .eq('recipient_email', normalizedEmail)
      .eq('template_key', 'welcome'),
    admin
      .from('user_events')
      .delete()
      .eq('user_email', normalizedEmail)
      .eq('event_type', 'account_confirmed'),
  ]);

  const fullName = authUserData?.user?.user_metadata?.full_name as string | undefined;
  const prenomMeta = authUserData?.user?.user_metadata?.prenom as string | undefined;
  const prenom = prenomMeta?.trim() || (fullName ? fullName.trim().split(' ')[0] : null) || null;

  const { buildWelcomeEmail, buildWelcomeSubject } = await import('@/lib/emails/welcome');
  const { resend, from, siteUrl, trackResendSendResult } = await loadEmailTools();
  const subject = buildWelcomeSubject();

  const result = await resend.emails.send({
    from,
    to: normalizedEmail,
    subject,
    html: buildWelcomeEmail({ prenom, dashboardUrl: `${siteUrl}/dashboard` }),
  });

  const tracked = await trackResendSendResult(result, {
    templateKey: 'welcome',
    recipientEmail: normalizedEmail,
    recipientUserId: userId,
    subject,
    legalEventType: 'welcome_email',
    legalReference: normalizedEmail,
    payload: { flow: 'admin_resend' },
  });

  if (!tracked.ok) {
    return fail(tracked.errorMessage ?? 'Erreur envoi', 500);
  }

  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_resend_confirmation',
    label: `E-mail de bienvenue renvoyé — ${normalizedEmail}`,
    metadata: { targetEmail: normalizedEmail, targetUserId: userId },
  });
  return NextResponse.json({ success: true });
}

/** Envoie le lien de confirmation (magiclink : le type signup exigerait le mot de passe). */
async function sendSignupConfirmation(
  admin: AdminClient,
  normalizedEmail: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email: normalizedEmail,
  });
  if (linkError || !linkData?.properties) {
    return { ok: false, error: linkError?.message ?? 'Erreur génération lien' };
  }

  const { confirmationInscriptionHtmlWithUrl, CONFIRMATION_INSCRIPTION_SUBJECT } = await import('@/lib/emails/confirmation-inscription');
  const { resend, from, siteUrl, trackResendSendResult } = await loadEmailTools();

  const props = linkData.properties as { hashed_token?: string; action_link: string };
  const confirmationUrl = props.hashed_token
    ? `${siteUrl}/auth/confirm?token_hash=${encodeURIComponent(props.hashed_token)}&type=magiclink`
    : props.action_link;

  const result = await resend.emails.send({
    from,
    to: normalizedEmail,
    subject: CONFIRMATION_INSCRIPTION_SUBJECT,
    html: confirmationInscriptionHtmlWithUrl(confirmationUrl),
  });

  const tracked = await trackResendSendResult(result, {
    templateKey: 'signup_confirmation',
    recipientEmail: normalizedEmail,
    subject: CONFIRMATION_INSCRIPTION_SUBJECT,
    legalEventType: 'signup_confirmation',
    legalReference: normalizedEmail,
    payload: { flow: 'admin_resend_confirmation' },
  });

  return tracked.ok ? { ok: true } : { ok: false, error: tracked.errorMessage ?? 'Erreur envoi' };
}

async function logConfirmationSent(requester: Requester, normalizedEmail: string, targetUserId?: string) {
  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_resend_confirmation',
    label: `Email de confirmation renvoyé via Resend — ${normalizedEmail}`,
    metadata: { targetEmail: normalizedEmail, ...(targetUserId ? { targetUserId } : {}) },
  });
}

export async function resendConfirmation({ admin, requester, email }: ActionContext) {
  if (!email) return fail('email requis', 400);
  const normalizedEmail = email.trim().toLowerCase();

  // generateLink créerait un compte pour une adresse inconnue : on refuse.
  const target = await findAdminAuthUserByEmail(admin, normalizedEmail);
  if (!target) {
    return fail('Aucun compte pour cet e-mail', 404);
  }

  const sent = await sendSignupConfirmation(admin, normalizedEmail);
  if (!sent.ok) return fail(sent.error, 500);

  await logConfirmationSent(requester, normalizedEmail, target.id);
  return NextResponse.json({ success: true });
}

/** Renvoi groupé : uniquement vers des comptes existants et non vérifiés, avec un bilan par compte. */
export async function bulkResendConfirmation(admin: AdminClient, requester: Requester, userIds: string[]) {
  let sent = 0;
  let skipped = 0;
  const failures: Array<{ email: string; error: string }> = [];

  for (const userId of userIds) {
    const { data } = await admin.auth.admin.getUserById(userId);
    const email = data?.user?.email?.toLowerCase();
    if (!email || data.user?.email_confirmed_at) {
      skipped += 1;
      continue;
    }

    // Espacement : Resend limite le débit d'envoi.
    if (sent + failures.length > 0) await new Promise((resolve) => setTimeout(resolve, BULK_SEND_PAUSE_MS));

    try {
      const result = await sendSignupConfirmation(admin, email);
      if (!result.ok) {
        failures.push({ email, error: result.error });
        continue;
      }
    } catch (error) {
      failures.push({ email, error: error instanceof Error ? error.message : 'Erreur envoi' });
      continue;
    }

    sent += 1;
    await logConfirmationSent(requester, email, userId);
  }

  return NextResponse.json({ success: true, sent, skipped, failures });
}

// Envoyer un email de réinitialisation de mot de passe
export async function resetPassword({ admin, requester, email }: ActionContext) {
  if (!email) return fail('email requis', 400);
  const normalizedEmail = email.trim().toLowerCase();

  // generateLink ne fait que créer le lien : l'envoi est à notre charge.
  const { data: linkData, error } = await admin.auth.admin.generateLink({
    type: 'recovery',
    email: normalizedEmail,
  });
  if (error || !linkData?.properties) {
    return fail(error?.message ?? 'Erreur génération lien', 500);
  }

  const { RESET_PASSWORD_SUBJECT, buildResetPasswordEmail } = await import('@/lib/emails/reset-password');
  const { resend, from, siteUrl, trackResendSendResult } = await loadEmailTools();

  const props = linkData.properties as { hashed_token?: string; action_link: string };
  const resetLink = props.hashed_token
    ? `${siteUrl}/auth/confirm?token_hash=${encodeURIComponent(props.hashed_token)}&type=recovery`
    : props.action_link;

  const result = await resend.emails.send({
    from,
    to: normalizedEmail,
    subject: RESET_PASSWORD_SUBJECT,
    html: buildResetPasswordEmail(resetLink),
  });

  const tracked = await trackResendSendResult(result, {
    templateKey: 'password_reset',
    recipientEmail: normalizedEmail,
    subject: RESET_PASSWORD_SUBJECT,
    legalEventType: 'password_reset',
    legalReference: normalizedEmail,
    payload: { flow: 'admin_reset_password' },
  });
  if (!tracked.ok) {
    return fail(tracked.errorMessage ?? 'Erreur envoi', 500);
  }

  // Rattachement du journal au compte visé : sans incidence sur l'envoi si la recherche échoue.
  const target = await findAdminAuthUserByEmail(admin, normalizedEmail).catch(() => null);
  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_reset_password',
    label: `Email de réinitialisation de mot de passe envoyé — ${normalizedEmail}`,
    metadata: { targetEmail: normalizedEmail, ...(target ? { targetUserId: target.id } : {}) },
  });
  return NextResponse.json({ success: true });
}
