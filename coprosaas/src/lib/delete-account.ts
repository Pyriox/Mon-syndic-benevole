// ============================================================
// Suppression d'un compte.
//
// À la demande de l'utilisateur, elle est différée (scheduleAccountDeletion) : réactivable
// pendant 30 jours (reactivateAccount), puis exécutée par le cron (purgeExpiredAccounts).
// L'admin et le cron des comptes inactifs suppriment directement (deleteAccount).
//
// Ordre de la suppression définitive :
//  1. résilier les abonnements Stripe (sinon la facturation continue sans syndic) ;
//  2. supprimer le compte : en cas d'échec, rien n'est détaché ni effacé ;
//  3. seulement ensuite, détacher et effacer les données personnelles.
// ============================================================
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { eraseUserPersonalData, type ErasureReason } from '@/lib/erase-user-data';
import { ACCOUNT_DELETION_GRACE_DAYS, getPendingDeletion, type PendingDeletion } from '@/lib/pending-deletion';

export type AccountDeletionResult =
  | { ok: true; erasureComplete: boolean; cancelledSubscriptions: number }
  | { ok: false; step: 'stripe' | 'account'; error: string; cancelledSubscriptions: number };

const ENDED_STATUSES = ['canceled', 'incomplete_expired'];
const MAX_PURGES_PER_RUN = 50;

const isMissing = (err: unknown) => (err as { code?: string } | null)?.code === 'resource_missing';

async function loadStripe() {
  const { getStripe } = await import('@/lib/stripe');
  return getStripe();
}

async function managedSubscriptionIds(admin: SupabaseClient, userId: string) {
  const { data, error } = await admin
    .from('coproprietes')
    .select('stripe_subscription_id')
    .eq('syndic_id', userId)
    .not('stripe_subscription_id', 'is', null);
  if (error) return { ids: [], error: error.message };
  return { ids: [...new Set((data ?? []).map((row) => row.stripe_subscription_id as string))], error: null };
}

async function cancelManagedSubscriptions(admin: SupabaseClient, userId: string) {
  const { ids, error } = await managedSubscriptionIds(admin, userId);
  if (error) return { cancelled: 0, error };
  if (ids.length === 0) return { cancelled: 0, error: null };

  const stripe = await loadStripe();
  let cancelled = 0;
  for (const id of ids) {
    try {
      const subscription = await stripe.subscriptions.retrieve(id);
      if (ENDED_STATUSES.includes(subscription.status)) continue;
      await stripe.subscriptions.cancel(id);
      cancelled += 1;
    } catch (err) {
      if (isMissing(err)) continue;
      console.error('[delete-account] Résiliation Stripe impossible', id, err);
      return { cancelled, error: `Résiliation de l’abonnement Stripe ${id} impossible` };
    }
  }
  return { cancelled, error: null };
}

/** Annule les résiliations programmées. Retourne un message en cas d'échec. */
async function resumeSubscriptions(ids: string[]): Promise<string | null> {
  if (ids.length === 0) return null;
  const stripe = await loadStripe();
  for (const id of ids) {
    try {
      const subscription = await stripe.subscriptions.retrieve(id);
      // Arrivé à son terme pendant le délai : il faudra se réabonner.
      if (ENDED_STATUSES.includes(subscription.status) || !subscription.cancel_at_period_end) continue;
      await stripe.subscriptions.update(id, { cancel_at_period_end: false });
    } catch (err) {
      if (isMissing(err)) continue;
      console.error('[delete-account] Reprise Stripe impossible', id, err);
      return `Reprise de l’abonnement Stripe ${id} impossible`;
    }
  }
  return null;
}

async function setMarketingUnsubscribed(admin: SupabaseClient, userId: string, value: boolean) {
  const { error } = await admin.from('profiles').update({ unsubscribe_marketing: value }).eq('id', userId);
  if (error) console.error('[delete-account] Préférence marketing non mise à jour', userId, error.message);
}

export async function scheduleAccountDeletion(
  admin: SupabaseClient,
  userId: string,
  now: Date = new Date(),
): Promise<{ ok: true; pending: PendingDeletion } | { ok: false; error: string }> {
  const { ids, error } = await managedSubscriptionIds(admin, userId);
  if (error) return { ok: false, error };

  const paused: string[] = [];
  if (ids.length > 0) {
    const stripe = await loadStripe();
    for (const id of ids) {
      try {
        const subscription = await stripe.subscriptions.retrieve(id);
        if (ENDED_STATUSES.includes(subscription.status)) continue;
        if (subscription.status === 'active' || subscription.status === 'trialing') {
          // Résiliation déjà demandée par l'utilisateur : la réactivation ne doit pas l'annuler.
          if (subscription.cancel_at_period_end) continue;
          await stripe.subscriptions.update(id, { cancel_at_period_end: true });
          paused.push(id);
        } else {
          // Impayé ou incomplet : Stripe continuerait de relancer le paiement.
          await stripe.subscriptions.cancel(id);
        }
      } catch (err) {
        if (isMissing(err)) continue;
        console.error('[delete-account] Résiliation Stripe impossible', id, err);
        await resumeSubscriptions(paused);
        return { ok: false, error: `Résiliation de l’abonnement Stripe ${id} impossible` };
      }
    }
  }

  const { data: profile } = await admin.from('profiles').select('unsubscribe_marketing').eq('id', userId).maybeSingle();
  const restoreMarketing = profile?.unsubscribe_marketing === false;
  if (restoreMarketing) await setMarketingUnsubscribed(admin, userId, true);

  const pending: PendingDeletion = {
    requested_at: now.toISOString(),
    scheduled_for: new Date(now.getTime() + ACCOUNT_DELETION_GRACE_DAYS * 86_400_000).toISOString(),
    paused_subscriptions: paused,
    restore_marketing: restoreMarketing,
  };
  const { error: updateError } = await admin.auth.admin.updateUserById(userId, {
    app_metadata: { pending_deletion: pending },
  });
  if (updateError) {
    await resumeSubscriptions(paused);
    if (restoreMarketing) await setMarketingUnsubscribed(admin, userId, false);
    return { ok: false, error: updateError.message };
  }

  return { ok: true, pending };
}

export async function reactivateAccount(
  admin: SupabaseClient,
  userId: string,
  pending: PendingDeletion,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const stripeError = await resumeSubscriptions(pending.paused_subscriptions);
  if (stripeError) return { ok: false, error: stripeError };

  if (pending.restore_marketing) await setMarketingUnsubscribed(admin, userId, false);

  // `null` retire la clé de app_metadata.
  const { error } = await admin.auth.admin.updateUserById(userId, { app_metadata: { pending_deletion: null } });
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** Supprime définitivement les comptes dont le délai de réactivation est écoulé. */
export async function purgeExpiredAccounts(
  admin: SupabaseClient,
  now: Date = new Date(),
): Promise<{ deleted: number; failed: string[] }> {
  const due: User[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`Liste des comptes impossible : ${error.message}`);
    due.push(...data.users.filter((user) => {
      const pending = getPendingDeletion(user.app_metadata);
      return pending !== null && Date.parse(pending.scheduled_for) <= now.getTime();
    }));
    if (data.users.length < 1000) break;
  }

  let deleted = 0;
  const failed: string[] = [];
  for (const user of due.slice(0, MAX_PURGES_PER_RUN)) {
    const result = await deleteAccount(admin, { userId: user.id, email: user.email, reason: 'user_request' });
    if (result.ok) {
      deleted += 1;
    } else {
      console.error('[delete-account] Purge impossible', user.id, result.error);
      failed.push(user.id);
    }
  }
  return { deleted, failed };
}

/** Suppression définitive et immédiate. */
export async function deleteAccount(
  admin: SupabaseClient,
  { userId, email, reason }: { userId: string; email: string | null | undefined; reason: ErasureReason },
): Promise<AccountDeletionResult> {
  const stripe = await cancelManagedSubscriptions(admin, userId);
  if (stripe.error) return { ok: false, step: 'stripe', error: stripe.error, cancelledSubscriptions: stripe.cancelled };

  // La suppression met user_id à NULL : on aligne d'abord les lignes rattachées à une ancienne
  // adresse, pour que l'effacement par e-mail ne les oublie pas.
  const normalizedEmail = email?.trim().toLowerCase();
  if (normalizedEmail) {
    for (const table of ['user_events', 'support_tickets']) {
      const { error } = await admin.from(table).update({ user_email: normalizedEmail }).eq('user_id', userId);
      if (error) console.error(`[delete-account] Alignement ${table} impossible`, error.message);
    }
  }

  const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
  if (deleteError) {
    return { ok: false, step: 'account', error: deleteError.message, cancelledSubscriptions: stripe.cancelled };
  }

  // Les clés étrangères s'en chargent normalement : ces écritures sont un filet de sécurité.
  const cleanup = await Promise.all([
    admin.from('coproprietes').update({ syndic_id: null }).eq('syndic_id', userId),
    admin.from('coproprietaires').update({ user_id: null }).eq('user_id', userId),
    admin.from('profiles').delete().eq('id', userId),
  ]);
  for (const { error } of cleanup) {
    if (error) console.error('[delete-account] Nettoyage incomplet', userId, error.message);
  }

  const erasure = await eraseUserPersonalData(admin, { userId, email, reason });
  if (!erasure.ok) console.error('[delete-account] Effacement incomplet', userId, erasure.errors);

  return { ok: true, erasureComplete: erasure.ok, cancelledSubscriptions: stripe.cancelled };
}
