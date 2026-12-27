// DELETE /api/admin/users — suppression complète d'un compte, avec restauration en cas d'échec.
import { NextResponse } from 'next/server';
import { eraseUserPersonalData } from '@/lib/erase-user-data';
import { logAdminAction } from '@/lib/user-event-log';
import { fail, type AdminClient, type Requester } from './shared';

export async function deleteUser(admin: AdminClient, requester: Requester, userId: string) {
  const [{ data: targetAdmin }, { count: adminCount }, { data: linkedCoproprietaires, error: linkedCoproprietairesError }] = await Promise.all([
    admin.from('admin_users').select('user_id, role').eq('user_id', userId).maybeSingle(),
    admin.from('admin_users').select('user_id', { count: 'exact', head: true }),
    admin.from('coproprietaires').select('id').eq('user_id', userId),
  ]);

  if (linkedCoproprietairesError) {
    return fail(linkedCoproprietairesError.message, 500);
  }

  if (targetAdmin && (adminCount ?? 0) <= 1) {
    return fail('Impossible de supprimer le dernier administrateur', 400);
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
    return fail(managedCoprosError.message, 500);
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
        return fail(`Résiliation de l’abonnement Stripe ${subscriptionId} impossible : le compte n’a pas été supprimé.`, 502);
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
      return fail(unlinkError.message, 500);
    }
  }

  let removedAdminRole = false;
  if (targetAdmin) {
    const { error: removeAdminError } = await admin.from('admin_users').delete().eq('user_id', userId);
    if (removeAdminError) {
      if (linkedCoproprietaireIds.length > 0) {
        await admin.from('coproprietaires').update({ user_id: userId }).in('id', linkedCoproprietaireIds);
      }
      return fail(removeAdminError.message, 500);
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

    return fail('Suppression incomplète, restauration automatique appliquée.', 500);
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
