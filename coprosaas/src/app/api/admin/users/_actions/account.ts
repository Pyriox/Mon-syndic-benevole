// Actions sur l'état d'un compte : vérification, invitation, rôles, suspension, marketing.
import { NextResponse } from 'next/server';
import { logAdminAction } from '@/lib/user-event-log';
import { fail, type ActionContext } from './shared';

// Forcer la vérification d'un compte sans envoyer d'email
export async function forceConfirm({ admin, requester, userId }: ActionContext) {
  if (!userId) return fail('userId requis', 400);
  const { error } = await admin.auth.admin.updateUserById(userId, { email_confirm: true });
  if (error) return fail(error.message, 500);
  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_force_confirm',
    label: `Compte vérifié manuellement — ${userId}`,
    metadata: { targetUserId: userId },
  });
  return NextResponse.json({ success: true });
}

export async function cancelInvitation({ admin, requester, userId }: ActionContext) {
  if (!userId) return fail('userId requis', 400);
  const { error } = await admin
    .from('invitations')
    .update({ statut: 'annulee' })
    .eq('id', userId);
  if (error) return fail(error.message, 500);
  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_invitation_cancelled',
    label: `Invitation annulée — ${userId}`,
    metadata: { invitationId: userId },
  });
  return NextResponse.json({ success: true });
}

// Basculer le rôle syndic ↔ membre (user_metadata.role)
export async function toggleRole({ admin, requester, userId }: ActionContext) {
  if (!userId) return fail('userId requis', 400);
  const { data: authUser, error: fetchError } = await admin.auth.admin.getUserById(userId);
  if (fetchError || !authUser) return fail(fetchError?.message ?? 'Utilisateur introuvable', 500);
  const currentMeta = (authUser.user.user_metadata ?? {}) as Record<string, unknown>;
  const isMembre = currentMeta.role === 'copropriétaire';
  const newRole = isMembre ? null : 'copropriétaire';
  const { error } = await admin.auth.admin.updateUserById(userId, {
    user_metadata: { ...currentMeta, role: newRole },
  });
  if (error) return fail(error.message, 500);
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
export async function toggleAdmin({ admin, requester, userId }: ActionContext) {
  if (!userId) return fail('userId requis', 400);

  if (userId === requester.id) {
    return fail('Modification de votre propre rôle admin interdite', 400);
  }

  const { data: existing } = await admin
    .from('admin_users')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle();

  if (existing) {
    const { count: adminCount } = await admin.from('admin_users').select('user_id', { count: 'exact', head: true });
    if ((adminCount ?? 0) <= 1) {
      return fail('Impossible de retirer le dernier administrateur', 400);
    }
    const { error } = await admin.from('admin_users').delete().eq('user_id', userId);
    if (error) return fail(error.message, 500);
    await logAdminAction({
      adminEmail: requester.email ?? '',
      eventType: 'admin_role_revoked',
      label: `Droits admin retirés — ${userId}`,
      severity: 'warning',
      metadata: { targetUserId: userId },
    });
    return NextResponse.json({ success: true, isAdmin: false });
  }

  const { error } = await admin.from('admin_users').insert({ user_id: userId, role: 'super_admin' });
  if (error) return fail(error.message, 500);
  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_role_granted',
    label: `Droits admin accordés — ${userId}`,
    metadata: { targetUserId: userId },
  });
  return NextResponse.json({ success: true, isAdmin: true });
}

export async function toggleSuspend({ admin, requester, userId }: ActionContext) {
  if (!userId) return fail('userId requis', 400);
  if (userId === requester.id) {
    return fail('Suspension de votre propre compte interdite', 400);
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
    return fail(authSuspendError.message, 500);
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
    return fail(profileError.message, 500);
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

export async function toggleMarketing({ admin, requester, userId }: ActionContext) {
  if (!userId) return fail('userId requis', 400);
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
  if (updateError) return fail(updateError.message, 500);
  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_user_updated',
    label: `E-mails marketing ${next ? 'désactivés' : 'réactivés'} (admin) — ${userId}`,
    metadata: { targetUserId: userId, unsubscribe_marketing: next },
  });
  return NextResponse.json({ success: true, unsubscribeMarketing: next });
}
