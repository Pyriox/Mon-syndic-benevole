// ============================================================
// API Admin — gestion des utilisateurs
// Toutes les actions requièrent d'être authentifié en tant qu'admin
//
// DELETE /api/admin/users?userId=xxx         → supprimer un utilisateur
// POST   /api/admin/users  { action, ... }   → actions : resend_confirmation, resend_welcome
// PATCH  /api/admin/users  { userId, ...coordonnées } → modifier le compte et ses fiches liées
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isAdminUser } from '@/lib/admin-config';
import { logAdminAction } from '@/lib/user-event-log';
import { eraseUserPersonalData } from '@/lib/erase-user-data';
import { findAdminAuthUserByEmail } from '@/lib/admin-auth-users';
import { asTrimmedString, isSafeId, isUuid, readJsonObject } from '@/lib/api-body';

async function checkAdmin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const admin = createAdminClient();
  return (await isAdminUser(user.id, admin)) ? user : null;
}

// ── DELETE : supprimer un utilisateur ────────────────────────
export async function DELETE(request: NextRequest) {
  const requester = await checkAdmin();
  if (!requester) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
  }

  const userId = request.nextUrl.searchParams.get('userId')?.trim() ?? '';
  if (!isUuid(userId)) {
    return NextResponse.json({ error: 'userId requis' }, { status: 400 });
  }

  if (userId === requester.id) {
    return NextResponse.json({ error: 'Suppression de votre propre compte interdite' }, { status: 400 });
  }

  const admin = createAdminClient();

  const [{ data: targetAdmin }, { count: adminCount }, { data: linkedCoproprietaires, error: linkedCoproprietairesError }] = await Promise.all([
    admin.from('admin_users').select('user_id, role').eq('user_id', userId).maybeSingle(),
    admin.from('admin_users').select('user_id', { count: 'exact', head: true }),
    admin.from('coproprietaires').select('id').eq('user_id', userId),
  ]);

  if (linkedCoproprietairesError) {
    return NextResponse.json({ error: linkedCoproprietairesError.message }, { status: 500 });
  }

  if (targetAdmin && (adminCount ?? 0) <= 1) {
    return NextResponse.json({ error: 'Impossible de supprimer le dernier administrateur' }, { status: 400 });
  }

  const linkedCoproprietaireIds = (linkedCoproprietaires ?? []).map((row) => row.id as string);

  // Résilier les abonnements Stripe des copropriétés gérées : sans cela, la facturation
  // continuerait pour une copropriété devenue orpheline (syndic_id → NULL).
  const { data: managedCopros, error: managedCoprosError } = await admin
    .from('coproprietes')
    .select('id, stripe_subscription_id')
    .eq('syndic_id', userId)
    .not('stripe_subscription_id', 'is', null);
  if (managedCoprosError) {
    return NextResponse.json({ error: managedCoprosError.message }, { status: 500 });
  }
  const subscriptionIds = [...new Set((managedCopros ?? []).map((row) => row.stripe_subscription_id as string))];
  if (subscriptionIds.length > 0) {
    const { getStripe } = await import('@/lib/stripe');
    const stripeClient = getStripe();
    for (const subscriptionId of subscriptionIds) {
      try {
        await stripeClient.subscriptions.cancel(subscriptionId);
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        if (code === 'resource_missing') continue; // déjà supprimé côté Stripe
        console.error('[admin/users] Résiliation Stripe impossible', subscriptionId, err);
        return NextResponse.json(
          { error: `Résiliation de l’abonnement Stripe ${subscriptionId} impossible : le compte n’a pas été supprimé.` },
          { status: 502 },
        );
      }
    }
  }

  // Délier les fiches coproprietaires avant suppression
  if (linkedCoproprietaireIds.length > 0) {
    const { error: unlinkError } = await admin
      .from('coproprietaires')
      .update({ user_id: null })
      .eq('user_id', userId);

    if (unlinkError) {
      return NextResponse.json({ error: unlinkError.message }, { status: 500 });
    }
  }

  let removedAdminRole = false;
  if (targetAdmin) {
    const { error: removeAdminError } = await admin.from('admin_users').delete().eq('user_id', userId);
    if (removeAdminError) {
      if (linkedCoproprietaireIds.length > 0) {
        await admin.from('coproprietaires').update({ user_id: userId }).in('id', linkedCoproprietaireIds);
      }
      return NextResponse.json({ error: removeAdminError.message }, { status: 500 });
    }
    removedAdminRole = true;
  }

  const { data: targetAuthUser } = await admin.auth.admin.getUserById(userId);
  const targetEmail = targetAuthUser?.user?.email ?? null;

  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) {
    if (removedAdminRole) {
      const { error: restoreAdminError } = await admin.from('admin_users').insert({ user_id: userId, role: targetAdmin?.role ?? 'super_admin' });
      if (restoreAdminError) {
        console.error('[admin/users] restore admin role error:', restoreAdminError.message);
      }
    }

    if (linkedCoproprietaireIds.length > 0) {
      const { error: relinkError } = await admin
        .from('coproprietaires')
        .update({ user_id: userId })
        .in('id', linkedCoproprietaireIds);
      if (relinkError) {
        console.error('[admin/users] restore coproprietaires link error:', relinkError.message);
      }
    }

    return NextResponse.json({ error: 'Suppression incomplète, restauration automatique appliquée.' }, { status: 500 });
  }

  // Compte supprimé : effacer journaux, e-mails et tickets liés (RGPD art. 17)
  const erasure = await eraseUserPersonalData(admin, { userId, email: targetEmail, reason: 'admin_deletion' });
  if (!erasure.ok) {
    console.error('[admin/users] Effacement incomplet', userId, erasure.errors);
  }
  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_user_deleted',
    label: `Compte supprimé — ${userId}`,
    severity: 'warning',
    metadata: { targetUserId: userId, targetWasAdmin: !!targetAdmin },
  });

  return NextResponse.json({ success: true, erasureComplete: erasure.ok });
}

// ── POST : actions sur un utilisateur ────────────────────────
export async function POST(request: NextRequest) {
  const requester = await checkAdmin();
  if (!requester) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
  }

  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: 'Requête invalide' }, { status: 400 });
  }
  const action = asTrimmedString(body.action);
  const email = asTrimmedString(body.email);
  const userId = asTrimmedString(body.userId);
  // Les invitations n'ont pas forcément un identifiant uuid ; les comptes, si.
  if (userId && !(action === 'cancel_invitation' ? isSafeId(userId) : isUuid(userId))) {
    return NextResponse.json({ error: 'userId invalide' }, { status: 400 });
  }

  const admin = createAdminClient();

  // Renvoyer l'e-mail de bienvenue (réinitialise l'état idempotent puis renvoie)
  if (action === 'resend_welcome') {
    if (!email || !userId) return NextResponse.json({ error: 'email et userId requis' }, { status: 400 });
    const normalizedEmail = email.toLowerCase();

    // Récupérer les métadonnées pour le prénom, et s'assurer que l'adresse correspond bien au compte ciblé
    const { data: authUserData } = await admin.auth.admin.getUserById(userId);
    if (authUserData?.user?.email?.toLowerCase() !== normalizedEmail) {
      return NextResponse.json({ error: 'L’e-mail ne correspond pas au compte ciblé' }, { status: 400 });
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
    const { trackResendSendResult } = await import('@/lib/email-delivery');
    const { Resend } = await import('resend');
    const { getCanonicalSiteUrl } = await import('@/lib/site-url');

    const resend = new Resend(process.env.RESEND_API_KEY);
    const FROM = `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'noreply@mon-syndic-benevole.fr'}>`;
    const SITE_URL = getCanonicalSiteUrl();
    const subject = buildWelcomeSubject();

    const result = await resend.emails.send({
      from: FROM,
      to: normalizedEmail,
      subject,
      html: buildWelcomeEmail({ prenom, dashboardUrl: `${SITE_URL}/dashboard` }),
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
      return NextResponse.json({ error: tracked.errorMessage ?? 'Erreur envoi' }, { status: 500 });
    }

    await logAdminAction({
      adminEmail: requester.email ?? '',
      eventType: 'admin_resend_confirmation',
      label: `E-mail de bienvenue renvoyé — ${normalizedEmail}`,
      metadata: { targetEmail: normalizedEmail, targetUserId: userId },
    });
    return NextResponse.json({ success: true });
  }

  // Renvoyer l'email de confirmation (en utilisant magiclink au lieu de signup qui requiert password)
  if (action === 'resend_confirmation') {
    if (!email) return NextResponse.json({ error: 'email requis' }, { status: 400 });
    const normalizedEmail = email.trim().toLowerCase();

    // generateLink créerait un compte pour une adresse inconnue : on refuse.
    if (!await findAdminAuthUserByEmail(admin, normalizedEmail)) {
      return NextResponse.json({ error: 'Aucun compte pour cet e-mail' }, { status: 404 });
    }

    const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
      type: 'magiclink',
      email: normalizedEmail,
    });
    if (linkError || !linkData?.properties) {
      return NextResponse.json({ error: linkError?.message ?? 'Erreur génération lien' }, { status: 500 });
    }

    const { confirmationInscriptionHtmlWithUrl, CONFIRMATION_INSCRIPTION_SUBJECT } = await import('@/lib/emails/confirmation-inscription');
    const { trackResendSendResult } = await import('@/lib/email-delivery');
    const { Resend } = await import('resend');
    const { getCanonicalSiteUrl } = await import('@/lib/site-url');

    const props = linkData.properties as { hashed_token?: string; action_link: string };
    const tokenHash = props.hashed_token;
    const confirmationUrl = tokenHash
      ? `${getCanonicalSiteUrl()}/auth/confirm?token_hash=${encodeURIComponent(tokenHash)}&type=magiclink`
      : props.action_link;

    const resendClient = new Resend(process.env.RESEND_API_KEY);
    const FROM_ADDR = `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'noreply@mon-syndic-benevole.fr'}>`;

    const result = await resendClient.emails.send({
      from: FROM_ADDR,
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

    if (!tracked.ok) {
      return NextResponse.json({ error: tracked.errorMessage ?? 'Erreur envoi' }, { status: 500 });
    }

    await logAdminAction({
      adminEmail: requester.email ?? '',
      eventType: 'admin_resend_confirmation',
      label: `Email de confirmation renvoyé via Resend — ${normalizedEmail}`,
      metadata: { targetEmail: normalizedEmail },
    });
    return NextResponse.json({ success: true });
  }

  // Forcer la vérification d'un compte sans envoyer d'email
  if (action === 'force_confirm') {
    if (!userId) return NextResponse.json({ error: 'userId requis' }, { status: 400 });
    const { error } = await admin.auth.admin.updateUserById(userId, { email_confirm: true });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    await logAdminAction({
      adminEmail: requester.email ?? '',
      eventType: 'admin_force_confirm',
      label: `Compte vérifié manuellement — ${userId}`,
      metadata: { targetUserId: userId },
    });
    return NextResponse.json({ success: true });
  }

  // Annuler une invitation
  if (action === 'cancel_invitation') {
    if (!userId) return NextResponse.json({ error: 'userId requis' }, { status: 400 });
    const { error } = await admin
      .from('invitations')
      .update({ statut: 'annulee' })
      .eq('id', userId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    await logAdminAction({
      adminEmail: requester.email ?? '',
      eventType: 'admin_invitation_cancelled',
      label: `Invitation annulée — ${userId}`,
      metadata: { invitationId: userId },
    });
    return NextResponse.json({ success: true });
  }

  // Envoyer un email de réinitialisation de mot de passe
  if (action === 'reset_password') {
    if (!email) return NextResponse.json({ error: 'email requis' }, { status: 400 });
    const normalizedEmail = email.trim().toLowerCase();

    // generateLink ne fait que créer le lien : l'envoi est à notre charge.
    const { data: linkData, error } = await admin.auth.admin.generateLink({
      type: 'recovery',
      email: normalizedEmail,
    });
    if (error || !linkData?.properties) {
      return NextResponse.json({ error: error?.message ?? 'Erreur génération lien' }, { status: 500 });
    }

    const { RESET_PASSWORD_SUBJECT, buildResetPasswordEmail } = await import('@/lib/emails/reset-password');
    const { trackResendSendResult } = await import('@/lib/email-delivery');
    const { Resend } = await import('resend');
    const { getCanonicalSiteUrl } = await import('@/lib/site-url');

    const props = linkData.properties as { hashed_token?: string; action_link: string };
    const resetLink = props.hashed_token
      ? `${getCanonicalSiteUrl()}/auth/confirm?token_hash=${encodeURIComponent(props.hashed_token)}&type=recovery`
      : props.action_link;

    const resendClient = new Resend(process.env.RESEND_API_KEY);
    const FROM_ADDR = `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'noreply@mon-syndic-benevole.fr'}>`;
    const result = await resendClient.emails.send({
      from: FROM_ADDR,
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
      return NextResponse.json({ error: tracked.errorMessage ?? 'Erreur envoi' }, { status: 500 });
    }

    await logAdminAction({
      adminEmail: requester.email ?? '',
      eventType: 'admin_reset_password',
      label: `Email de réinitialisation de mot de passe envoyé — ${normalizedEmail}`,
      metadata: { targetEmail: normalizedEmail },
    });
    return NextResponse.json({ success: true });
  }

  // Basculer le rôle syndic ↔ membre (user_metadata.role)
  if (action === 'toggle_role') {
    if (!userId) return NextResponse.json({ error: 'userId requis' }, { status: 400 });
    const { data: authUser, error: fetchError } = await admin.auth.admin.getUserById(userId);
    if (fetchError || !authUser) return NextResponse.json({ error: fetchError?.message ?? 'Utilisateur introuvable' }, { status: 500 });
    const currentMeta = (authUser.user.user_metadata ?? {}) as Record<string, unknown>;
    const isMembre = currentMeta.role === 'copropriétaire';
    const newRole = isMembre ? null : 'copropriétaire';
    const { error } = await admin.auth.admin.updateUserById(userId, {
      user_metadata: { ...currentMeta, role: newRole },
    });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    await logAdminAction({
      adminEmail: requester.email ?? '',
      eventType: 'admin_role_changed',
      label: `Rôle changé ${isMembre ? 'membre → syndic' : 'syndic → membre'} — ${userId}`,
      severity: 'warning',
      metadata: { targetUserId: userId, from: isMembre ? 'membre' : 'syndic', to: isMembre ? 'syndic' : 'membre' },
    });
    return NextResponse.json({ success: true, newRole: isMembre ? 'syndic' : 'membre' });
  }

  // Accorder / retirer le rôle admin
  if (action === 'toggle_admin') {
    if (!userId) return NextResponse.json({ error: 'userId requis' }, { status: 400 });

    if (userId === requester.id) {
      return NextResponse.json({ error: 'Modification de votre propre rôle admin interdite' }, { status: 400 });
    }

    const { data: existing } = await admin
      .from('admin_users')
      .select('user_id')
      .eq('user_id', userId)
      .maybeSingle();

    if (existing) {
      const { count: adminCount } = await admin.from('admin_users').select('user_id', { count: 'exact', head: true });
      if ((adminCount ?? 0) <= 1) {
        return NextResponse.json({ error: 'Impossible de retirer le dernier administrateur' }, { status: 400 });
      }
      const { error } = await admin.from('admin_users').delete().eq('user_id', userId);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      await logAdminAction({
        adminEmail: requester.email ?? '',
        eventType: 'admin_role_revoked',
        label: `Droits admin retirés — ${userId}`,
        severity: 'warning',
        metadata: { targetUserId: userId },
      });
      return NextResponse.json({ success: true, isAdmin: false });
    } else {
      const { error } = await admin.from('admin_users').insert({ user_id: userId, role: 'super_admin' });
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      await logAdminAction({
        adminEmail: requester.email ?? '',
        eventType: 'admin_role_granted',
        label: `Droits admin accordés — ${userId}`,
        metadata: { targetUserId: userId },
      });
      return NextResponse.json({ success: true, isAdmin: true });
    }
  }

  // ── Suspendre / réactiver un compte ─────────────────────────
  if (action === 'toggle_suspend') {
    if (!userId) return NextResponse.json({ error: 'userId requis' }, { status: 400 });
    if (userId === requester.id) {
      return NextResponse.json({ error: 'Suspension de votre propre compte interdite' }, { status: 400 });
    }
    // Vérifier l'état actuel
    const { data: profile } = await admin
      .from('profiles')
      .select('suspended_at')
      .eq('id', userId)
      .maybeSingle();
    const isSuspended = !!(profile as { suspended_at?: string | null } | null)?.suspended_at;
    const newSuspendedAt = isSuspended ? null : new Date().toISOString();
    const nextBanDuration = isSuspended ? 'none' : '876600h';
    const rollbackBanDuration = isSuspended ? '876600h' : 'none';

    // Bloquer / débloquer d'abord la session via Supabase Auth
    const { error: authSuspendError } = await admin.auth.admin.updateUserById(userId, {
      ban_duration: nextBanDuration,
    });

    if (authSuspendError) {
      return NextResponse.json({ error: authSuspendError.message }, { status: 500 });
    }

    // Puis persister la trace applicative. En cas d'échec, rollback de l'état Auth.
    const { error: profileError } = await admin
      .from('profiles')
      .upsert({ id: userId, suspended_at: newSuspendedAt }, { onConflict: 'id' });

    if (profileError) {
      const { error: rollbackError } = await admin.auth.admin.updateUserById(userId, {
        ban_duration: rollbackBanDuration,
      });
      if (rollbackError) {
        console.error('[admin/users] rollback suspend auth error:', rollbackError.message);
      }
      return NextResponse.json({ error: profileError.message }, { status: 500 });
    }

    await logAdminAction({
      adminEmail: requester.email ?? '',
      eventType: isSuspended ? 'admin_account_unsuspended' : 'admin_account_suspended',
      label: isSuspended ? `Compte réactivé — ${userId}` : `Compte suspendu — ${userId}`,
      severity: 'warning',
      metadata: { targetUserId: userId },
    });
    return NextResponse.json({ success: true, suspended: !isSuspended });
  }
  // ── Modifier l'abonnement aux e-mails marketing ─────────────────────────
  if (action === 'toggle_marketing') {
    if (!userId) return NextResponse.json({ error: 'userId requis' }, { status: 400 });
    const { data: profile } = await admin
      .from('profiles')
      .select('unsubscribe_marketing')
      .eq('id', userId)
      .maybeSingle();
    const current = !!(profile as { unsubscribe_marketing?: boolean } | null)?.unsubscribe_marketing;
    const next = !current;
    const { error: updateError } = await admin
      .from('profiles')
      .upsert({ id: userId, unsubscribe_marketing: next }, { onConflict: 'id' });
    if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 });
    await logAdminAction({
      adminEmail: requester.email ?? '',
      eventType: 'admin_user_updated',
      label: `E-mails marketing ${next ? 'désactivés' : 'réactivés'} (admin) — ${userId}`,
      metadata: { targetUserId: userId, unsubscribe_marketing: next },
    });
    return NextResponse.json({ success: true, unsubscribeMarketing: next });
  }
  return NextResponse.json({ error: 'Action inconnue' }, { status: 400 });
}

// ── PATCH : modifier email et/ou nom d’un utilisateur ────────────────────
export async function PATCH(request: NextRequest) {
  const requester = await checkAdmin();
  if (!requester) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
  }

  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: 'Requête invalide' }, { status: 400 });
  }
  const userIdValue = asTrimmedString(body.userId);

  if (!isUuid(userIdValue)) {
    return NextResponse.json({ error: 'userId requis' }, { status: 400 });
  }
  const userId = userIdValue;

  const allowedFields = ['email', 'fullName', 'prenom', 'nom', 'telephone', 'adresse', 'complement_adresse', 'code_postal', 'ville'] as const;
  for (const field of allowedFields) {
    if (body[field] !== undefined && typeof body[field] !== 'string') {
      return NextResponse.json({ error: `Champ invalide : ${field}` }, { status: 400 });
    }
  }
  const fields = Object.fromEntries(allowedFields.filter((field) => typeof body[field] === 'string').map((field) => [field, (body[field] as string).trim()]));
  if (Object.keys(fields).length === 0) {
    return NextResponse.json({ error: 'Aucun champ à mettre à jour' }, { status: 400 });
  }
  if (fields.email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) {
    return NextResponse.json({ error: 'Adresse e-mail invalide' }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: target, error: targetError } = await admin.auth.admin.getUserById(userId.trim());
  if (targetError || !target.user) {
    return NextResponse.json({ error: targetError?.message ?? 'Utilisateur introuvable' }, { status: 404 });
  }

  const ficheFields = ['prenom', 'nom', 'telephone', 'adresse', 'complement_adresse', 'code_postal', 'ville'] as const;
  const ficheUpdates: Record<string, string | null> = {};
  for (const field of ficheFields) {
    if (fields[field] !== undefined) ficheUpdates[field] = fields[field] || null;
  }
  if (fields.email !== undefined) ficheUpdates.email = fields.email.toLowerCase();
  const { data: fiches, error: fichesError } = await admin.from('coproprietaires').select('id').eq('user_id', userId.trim());
  if (fichesError) return NextResponse.json({ error: fichesError.message }, { status: 500 });
  if (!fiches?.length && ficheFields.some((field) => fields[field] !== undefined && !['nom', 'prenom'].includes(field))) {
    return NextResponse.json({ error: 'Aucune fiche copropriétaire liée : impossible d’enregistrer les coordonnées postales ou le téléphone.' }, { status: 409 });
  }

  const metadata = { ...target.user.user_metadata };
  if (fields.fullName !== undefined) metadata.full_name = fields.fullName;
  if (fields.prenom !== undefined) metadata.prenom = fields.prenom;
  if (fields.telephone !== undefined) {
    metadata.phone = fields.telephone;
    metadata.telephone = fields.telephone;
  }
  const { error: authError } = await admin.auth.admin.updateUserById(userId.trim(), {
    ...(fields.email !== undefined ? { email: fields.email.toLowerCase() } : {}),
    user_metadata: metadata,
  });
  if (authError) return NextResponse.json({ error: authError.message }, { status: 500 });

  const profileUpdates: Record<string, string | null> = {};
  if (fields.fullName !== undefined) profileUpdates.full_name = fields.fullName || null;
  if (fields.prenom !== undefined) profileUpdates.prenom = fields.prenom || null;
  if (fields.email !== undefined) profileUpdates.email = fields.email.toLowerCase();
  if (Object.keys(profileUpdates).length > 0) {
    const { error } = await admin.from('profiles').upsert({ id: userId.trim(), ...profileUpdates }, { onConflict: 'id' });
    if (error) return NextResponse.json({ error: `Compte mis à jour, mais synchronisation du profil impossible : ${error.message}` }, { status: 500 });
  }
  if (Object.keys(ficheUpdates).length > 0 && fiches?.length) {
    const { error } = await admin.from('coproprietaires').update(ficheUpdates).eq('user_id', userId.trim());
    if (error) return NextResponse.json({ error: `Compte mis à jour, mais synchronisation des fiches impossible : ${error.message}` }, { status: 500 });
  }

  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_user_updated',
    label: `Utilisateur modifié — ${userId}`,
    metadata: {
      targetUserId: userId,
      updatedFields: Object.keys(fields),
    },
  });

  return NextResponse.json({ success: true });
}
