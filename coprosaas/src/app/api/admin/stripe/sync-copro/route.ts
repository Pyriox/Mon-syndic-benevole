// ============================================================
// POST /api/admin/stripe/sync-copro
// Force la resynchronisation d'une copropriété depuis Stripe.
// Utile quand un webhook Stripe n'a pas été reçu.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/admin-request';
import {
  getStripe,
  extractStripeSubscriptionSnapshot,
  mapStripeSubscriptionStatus,
} from '@/lib/stripe';
import { syncCoproAddonsFromSnapshot } from '@/lib/stripe-addon-management';
import { logAdminAction } from '@/lib/user-event-log';
import { asTrimmedString, isUuid, readJsonObject } from '@/lib/api-body';

export async function POST(req: NextRequest) {
  const context = await getRequestAdmin();
  if (!context) {
    return NextResponse.json({ message: 'Non autorisé' }, { status: 403 });
  }
  const { user, admin } = context;

  const body = await readJsonObject(req);
  const coproId = asTrimmedString(body?.coproId);
  if (!isUuid(coproId)) {
    return NextResponse.json({ message: 'coproId requis' }, { status: 400 });
  }

  // Récupérer la copropriété
  const { data: copro, error: coproError } = await admin
    .from('coproprietes')
    .select('id, nom, stripe_subscription_id, stripe_customer_id, plan')
    .eq('id', coproId)
    .maybeSingle();

  if (coproError || !copro) {
    return NextResponse.json({ message: 'Copropriété introuvable' }, { status: 404 });
  }

  const stripeClient = getStripe();
  const logSync = (before: string | null, after: string) => logAdminAction({
    adminEmail: user.email ?? '',
    eventType: 'admin_stripe_sync',
    label: `Synchronisation Stripe — ${copro.nom} (${before ?? '∅'} → ${after})`,
    coproprieteId: coproId,
    metadata: { coproId, before, after },
  });

  // Cas 1 : on a un stripe_subscription_id → sync directe
  if (copro.stripe_subscription_id) {
    try {
      const sub = await stripeClient.subscriptions.retrieve(copro.stripe_subscription_id, {
        expand: ['items.data.price.product'],
      });
      const snapshot = extractStripeSubscriptionSnapshot(sub);
      const newPlan = mapStripeSubscriptionStatus(snapshot.status, snapshot.currentPeriodEnd);

      const { error: updateError } = await admin
        .from('coproprietes')
        .update({
          plan: newPlan,
          plan_id: snapshot.planId,
          plan_period_end: snapshot.currentPeriodEnd,
          plan_cancel_at_period_end: snapshot.cancelAtPeriodEnd,
          trial_used: true,
        })
        .eq('id', coproId);
      if (updateError) {
        return NextResponse.json({ message: `Mise à jour impossible : ${updateError.message}` }, { status: 500 });
      }

      await syncCoproAddonsFromSnapshot(coproId, snapshot);
      await logSync(copro.plan, newPlan);

      return NextResponse.json({
        ok: true,
        coproNom: copro.nom,
        before: copro.plan,
        after: newPlan,
        periodEnd: snapshot.currentPeriodEnd,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Abonnement supprimé côté Stripe
      if ((err as { code?: string } | null)?.code === 'resource_missing') {
        const { error: resetError } = await admin
          .from('coproprietes')
          .update({ plan: 'inactif', plan_cancel_at_period_end: false, stripe_subscription_id: null })
          .eq('id', coproId);
        if (resetError) {
          return NextResponse.json({ message: `Mise à jour impossible : ${resetError.message}` }, { status: 500 });
        }
        await logSync(copro.plan, 'inactif');
        return NextResponse.json({ ok: true, coproNom: copro.nom, before: copro.plan, after: 'inactif', note: 'Abonnement Stripe introuvable' });
      }
      return NextResponse.json({ message: `Erreur Stripe : ${msg}` }, { status: 502 });
    }
  }

  // Cas 2 : pas de subscription_id mais on a un customer_id → chercher l'abonnement en cours
  if (copro.stripe_customer_id) {
    try {
      const subs = await stripeClient.subscriptions.list({
        customer: copro.stripe_customer_id,
        status: 'all',
        limit: 100,
      });
      // Un abonnement résilié ou expiré ne doit jamais être rattaché à nouveau.
      const currentSubs = subs.data.filter((s) => !['canceled', 'incomplete_expired'].includes(s.status));
      const activeSub = currentSubs.find((s) =>
        ['active', 'past_due', 'trialing'].includes(s.status)
      ) ?? currentSubs[0];

      if (!activeSub) {
        return NextResponse.json({ ok: false, message: 'Aucun abonnement Stripe en cours pour ce client' }, { status: 404 });
      }

      // Retrieve pour avoir les items expandés (max 4 niveaux : items.data.price.product)
      const fullSub = await stripeClient.subscriptions.retrieve(activeSub.id, {
        expand: ['items.data.price.product'],
      });
      const snapshot = extractStripeSubscriptionSnapshot(fullSub);
      const newPlan = mapStripeSubscriptionStatus(fullSub.status, snapshot.currentPeriodEnd);

      const { error: updateError } = await admin
        .from('coproprietes')
        .update({
          stripe_subscription_id: activeSub.id,
          plan: newPlan,
          plan_id: snapshot.planId,
          plan_period_end: snapshot.currentPeriodEnd,
          plan_cancel_at_period_end: snapshot.cancelAtPeriodEnd,
          trial_used: true,
        })
        .eq('id', coproId);
      if (updateError) {
        return NextResponse.json({ message: `Mise à jour impossible : ${updateError.message}` }, { status: 500 });
      }

      await syncCoproAddonsFromSnapshot(coproId, snapshot);
      await logSync(copro.plan, newPlan);

      return NextResponse.json({
        ok: true,
        coproNom: copro.nom,
        before: copro.plan,
        after: newPlan,
        periodEnd: snapshot.currentPeriodEnd,
        note: 'Abonnement retrouvé via customer_id',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return NextResponse.json({ message: `Erreur Stripe : ${msg}` }, { status: 502 });
    }
  }

  return NextResponse.json({ ok: false, message: 'Aucun identifiant Stripe associé à cette copropriété' }, { status: 422 });
}
