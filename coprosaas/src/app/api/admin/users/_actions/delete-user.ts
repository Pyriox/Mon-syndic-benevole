// DELETE /api/admin/users — suppression complète d'un compte.
import { NextResponse } from 'next/server';
import { deleteAccount } from '@/lib/delete-account';
import { logAdminAction } from '@/lib/user-event-log';
import { fail, type AdminClient, type Requester } from './shared';

export async function deleteUser(admin: AdminClient, requester: Requester, userId: string) {
  const [{ data: targetAdmin }, { count: adminCount }, { data: targetAuthUser }] = await Promise.all([
    admin.from('admin_users').select('user_id').eq('user_id', userId).maybeSingle(),
    admin.from('admin_users').select('user_id', { count: 'exact', head: true }),
    admin.auth.admin.getUserById(userId),
  ]);

  if (targetAdmin && (adminCount ?? 0) <= 1) {
    return fail('Impossible de supprimer le dernier administrateur', 400);
  }

  const result = await deleteAccount(admin, {
    userId,
    email: targetAuthUser?.user?.email ?? null,
    reason: 'admin_deletion',
  });
  if (!result.ok) {
    const cancelled = result.cancelledSubscriptions > 0 ? ' Attention : son abonnement Stripe a déjà été résilié.' : '';
    return fail(
      `${result.error}. Le compte n’a pas été supprimé.${cancelled}`,
      result.step === 'stripe' ? 502 : 500,
    );
  }

  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_user_deleted',
    label: `Compte supprimé — ${userId}`,
    severity: 'warning',
    metadata: { targetUserId: userId, targetWasAdmin: !!targetAdmin },
  });

  return NextResponse.json({ success: true, erasureComplete: result.erasureComplete });
}
