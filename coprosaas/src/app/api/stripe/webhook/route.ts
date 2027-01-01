// POST /api/stripe/webhook
// Reçoit les événements Stripe et met à jour la table coproprietes en conséquence.
// UN abonnement Stripe = UNE copropriété.
import { NextRequest, NextResponse } from 'next/server';
import { extractStripeSubscriptionSnapshot, mapStripeSubscriptionStatus, stripe, type StripeSubscriptionSnapshot } from '@/lib/stripe';
import { syncCoproAddonsFromSnapshot } from '@/lib/stripe-addon-management';
import { isEndedSubscription, retrieveSubscription } from '@/lib/stripe-subscriptions';
import { createAdminClient } from '@/lib/supabase/admin';
import Stripe from 'stripe';
import { Resend } from 'resend';
import {
  buildTrialStartedEmail, buildTrialStartedSubject,
  buildSubscriptionCreatedEmail, buildSubscriptionCreatedSubject,
  buildTrialToPaidEmail, buildTrialToPaidSubject,
  buildRenewalEmail, buildRenewalSubject,
  buildPaymentFailedEmail, buildPaymentFailedSubject,
  buildCancelledEmail, buildCancelledSubject,
  buildCancelScheduledEmail, buildCancelScheduledSubject,
  type SubscriptionEmailParams,
} from '@/lib/emails/subscription';
import { trackResendSendResult } from '@/lib/email-delivery';
import { getCanonicalSiteUrl } from '@/lib/site-url';
import { invalidateAdminStripeCache } from '@/lib/admin-stripe-cache';

const resend = new Resend(process.env.RESEND_API_KEY);
const FROM = `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'noreply@mon-syndic-benevole.fr'}>`;
const SITE_URL = getCanonicalSiteUrl();

/**
 * Envoie un événement `purchase` à GA4 via le Measurement Protocol (server-side).
 * Best-effort : les erreurs sont loggées mais n'interrompent pas le traitement du webhook.
 */
async function sendGa4PurchaseEvent(params: {
  transactionId: string;
  clientId: string;
  amountCents: number | null;
  currency: string;
  planId: string | null;
}): Promise<void> {
  const measurementId = process.env.NEXT_PUBLIC_GA_ID;
  const apiSecret = process.env.GA4_API_SECRET;
  if (!measurementId || !apiSecret) return;

  const value = params.amountCents != null ? params.amountCents / 100 : 0;

  try {
    await fetch(
      `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(measurementId)}&api_secret=${encodeURIComponent(apiSecret)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: params.clientId,
          events: [{
            name: 'purchase',
            params: {
              transaction_id: params.transactionId,
              value,
              currency: params.currency.toUpperCase(),
              items: [{
                item_id: params.planId ?? 'unknown',
                item_name: getPlanLabel(params.planId),
                quantity: 1,
                price: value,
              }],
            },
          }],
        }),
      }
    );
  } catch (e) {
    console.error('[GA4 MP] Erreur envoi purchase event:', e);
  }
}

function getPlanLabel(planId: string | null | undefined): string {
  if (planId === 'illimite') return 'Illimité';
  if (planId === 'confort') return 'Confort';
  return 'Essentiel';
}

async function getSyndicInfoByCoproId(
  supabase: ReturnType<typeof createAdminClient>,
  coproId: string,
): Promise<{ email: string | null; prenom: string | null; coproNom: string | null; userId: string | null }> {
  const { data: copro } = await supabase
    .from('coproprietes')
    .select('syndic_id, nom')
    .eq('id', coproId)
    .maybeSingle();
  if (!copro?.syndic_id) return { email: null, prenom: null, coproNom: copro?.nom ?? null, userId: null };
  const { data: { user } } = await supabase.auth.admin.getUserById(copro.syndic_id);
  const prenom = (((user?.user_metadata?.prenom as string | undefined)?.trim()) ||
    (user?.user_metadata?.full_name as string | undefined)?.split(' ')[0]) ?? null;
  return { email: user?.email ?? null, prenom, coproNom: copro.nom, userId: copro.syndic_id };
}

/** Enregistre un événement dans user_events (non bloquant). */
async function logUserEvent(
  adminClient: ReturnType<typeof createAdminClient>,
  email: string,
  event_type: string,
  label: string,
  userId?: string | null,
): Promise<void> {
  if (!email) return;
  await Promise.resolve(
    adminClient
      .from('user_events')
      .insert({ user_id: userId ?? null, user_email: email.toLowerCase(), event_type, label }),
  ).catch((e: Error) => console.warn('[logUserEvent]', e?.message));
}

async function sendStripeEmail(params: {
  to: string;
  subject: string;
  html: string;
  context: string;
  templateKey: string;
  coproprieteId?: string | null;
  recipientUserId?: string | null;
  legalEventType?: string | null;
  legalReference?: string | null;
  payload?: Record<string, unknown>;
}): Promise<void> {
  const result = await resend.emails.send({
    from: FROM,
    to: params.to,
    subject: params.subject,
    html: params.html,
  });

  const tracked = await trackResendSendResult(result, {
    templateKey: params.templateKey,
    recipientEmail: params.to,
    recipientUserId: params.recipientUserId ?? null,
    coproprieteId: params.coproprieteId ?? null,
    subject: params.subject,
    legalEventType: params.legalEventType ?? params.context,
    legalReference: params.legalReference ?? null,
    payload: params.payload ?? { context: params.context },
  });

  if (!tracked.ok) {
    throw new Error(`[${params.context}] ${tracked.errorMessage}`);
  }
}

// ⚠️ Ne pas parser le body en JSON — Stripe exige le raw body pour vérifier la signature.
export const runtime = 'nodejs';

type StripeWebhookStatus = 'processing' | 'processed' | 'failed';

// Au-delà, un traitement encore « en cours » est considéré comme interrompu (fonction tuée).
const STALE_PROCESSING_MS = 5 * 60_000;

async function reserveStripeWebhookEvent(event: Stripe.Event): Promise<'reserved' | 'duplicate' | 'in_progress'> {
  const supabase = createAdminClient();
  const { error } = await supabase.from('stripe_webhook_events').insert({
    stripe_event_id: event.id,
    event_type: event.type,
    status: 'processing' satisfies StripeWebhookStatus,
  });

  if (!error) return 'reserved';
  if (error.code !== '23505') throw new Error(`[stripe_webhook_events] ${error.message}`);

  const { data: row, error: readError } = await supabase
    .from('stripe_webhook_events')
    .select('status, received_at')
    .eq('stripe_event_id', event.id)
    .maybeSingle();
  if (readError || !row) throw new Error(`[stripe_webhook_events] ${readError?.message ?? 'événement introuvable'}`);
  if (row.status === 'processed') return 'duplicate';

  const stale = Date.now() - Date.parse(row.received_at) > STALE_PROCESSING_MS;
  if (row.status === 'processing' && !stale) return 'in_progress';

  // Reprise d'un échec : une seule des relances simultanées l'emporte
  const { data: claimed, error: claimError } = await supabase
    .from('stripe_webhook_events')
    .update({ status: 'processing', received_at: new Date().toISOString(), processed_at: null, failure_reason: null })
    .eq('stripe_event_id', event.id)
    .eq('status', row.status)
    .eq('received_at', row.received_at)
    .select('stripe_event_id');
  if (claimError) throw new Error(`[stripe_webhook_events] ${claimError.message}`);
  return claimed?.length ? 'reserved' : 'in_progress';
}

async function markStripeWebhookEvent(
  eventId: string,
  status: StripeWebhookStatus,
  failureReason?: string,
): Promise<void> {
  const supabase = createAdminClient();
  const updates: Record<string, unknown> = {
    status,
    processed_at: new Date().toISOString(),
  };

  if (failureReason) {
    updates.failure_reason = failureReason.slice(0, 1000);
  }

  const { error } = await supabase
    .from('stripe_webhook_events')
    .update(updates)
    .eq('stripe_event_id', eventId);
  if (error) console.error('[Stripe webhook] Statut de l’événement non enregistré:', eventId, error.message);
}

type PlanState = 'actif' | 'inactif' | 'passe_du' | 'essai' | 'resilie';

type CoproRow = {
  id: string;
  plan_id: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
};

/** Copropriété visée : métadonnée de l'objet Stripe, sinon client Stripe. */
async function findCopro(coproId: string | null | undefined, customerId: string | null | undefined): Promise<CoproRow | null> {
  if (!coproId && !customerId) return null;
  const supabase = createAdminClient();
  const query = supabase.from('coproprietes').select('id, plan_id, stripe_customer_id, stripe_subscription_id');
  const { data, error } = await (coproId ? query.eq('id', coproId) : query.eq('stripe_customer_id', customerId as string)).maybeSingle();
  if (error) throw new Error(`[coproprietes] ${error.message}`);
  return data as CoproRow | null;
}

/** Met à jour les champs d'abonnement sur la table coproprietes. */
async function updateCoproSubscription(coproId: string, data: {
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  plan_id?: string | null;
  plan?: PlanState;
  plan_period_end?: string | null;
  plan_cancel_at_period_end?: boolean;
  trial_used?: boolean;
}) {
  const supabase = createAdminClient();
  const update: Record<string, unknown> = {
    stripe_subscription_id: data.stripe_subscription_id,
    plan_id:                data.plan_id,
    plan:                   data.plan ?? 'inactif',
    plan_period_end:        data.plan_period_end,
    plan_cancel_at_period_end: data.plan_cancel_at_period_end ?? false,
  };
  if (data.trial_used) update.trial_used = true;
  // N'écraser stripe_customer_id que si explicitement fourni
  if (data.stripe_customer_id !== undefined) {
    update.stripe_customer_id = data.stripe_customer_id;
  }
  const { error } = await supabase
    .from('coproprietes')
    .update(update)
    .eq('id', coproId);
  if (error) throw new Error(`[coproprietes] ${error.message}`);
}

async function syncCoproAddons(coproId: string, snapshot: StripeSubscriptionSnapshot | null) {
  await syncCoproAddonsFromSnapshot(coproId, snapshot);
}

/**
 * Applique l'état ACTUEL d'un abonnement, relu chez Stripe : l'ordre de livraison des
 * événements n'a ainsi pas d'effet. Retourne `null` si l'événement concerne un
 * abonnement qui n'est plus celui de la copropriété.
 */
async function applySubscription(
  copro: CoproRow,
  subscriptionId: string,
  options: { trialUsed?: boolean; skipEnded?: boolean } = {},
) {
  const subscription = await retrieveSubscription(subscriptionId);
  const attached = copro.stripe_subscription_id;
  const ended = !subscription || isEndedSubscription(subscription.status);

  if (ended) {
    // Aussi après un transfert : la copropriété détachée n'est jamais rattachée à l'ancien client.
    if (attached !== subscriptionId || options.skipEnded) return null;
    const plan: PlanState = subscription?.status === 'incomplete_expired' ? 'inactif' : 'resilie';
    // Les options d'abord : en cas d'échec, la relance retrouve encore l'abonnement rattaché.
    await syncCoproAddons(copro.id, null);
    await updateCoproSubscription(copro.id, {
      stripe_subscription_id: null,
      plan_id: null,
      plan,
      plan_period_end: null,
      plan_cancel_at_period_end: false,
    });
    return { plan, snapshot: extractStripeSubscriptionSnapshot(subscription ?? { id: subscriptionId, status: 'canceled' }) };
  }

  if (attached && attached !== subscriptionId) {
    const current = await retrieveSubscription(attached);
    if (current && !isEndedSubscription(current.status)) {
      console.error('[Stripe webhook] Deux abonnements actifs pour la copropriété', copro.id, attached, subscriptionId);
      if (current.created > subscription.created) return null;
    }
  }

  const snapshot = extractStripeSubscriptionSnapshot(subscription);
  const plan = mapStripeSubscriptionStatus(snapshot.status, snapshot.currentPeriodEnd) as PlanState;
  await updateCoproSubscription(copro.id, {
    stripe_customer_id: snapshot.customerId ?? undefined,
    stripe_subscription_id: snapshot.subscriptionId,
    plan_id: snapshot.planId,
    plan,
    plan_period_end: snapshot.currentPeriodEnd,
    plan_cancel_at_period_end: snapshot.cancelAtPeriodEnd,
    trial_used: options.trialUsed || snapshot.status === 'trialing',
  });
  await syncCoproAddons(copro.id, snapshot);
  return { plan, snapshot };
}

/** Abonnement d'une facture, selon la version d'API Stripe. */
function getInvoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const raw = invoice as unknown as {
    subscription?: string | { id: string } | null;
    parent?: { subscription_details?: { subscription?: string | { id: string } | null } | null } | null;
  };
  const value = raw.parent?.subscription_details?.subscription ?? raw.subscription;
  return typeof value === 'string' ? value : value?.id ?? null;
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const sig = req.headers.get('stripe-signature');
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!sig || !webhookSecret) {
    return NextResponse.json({ error: 'Signature ou secret manquant.' }, { status: 400 });
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Signature invalide';
    return NextResponse.json({ error: `Webhook error: ${msg}` }, { status: 400 });
  }

  try {
    const reservation = await reserveStripeWebhookEvent(event);
    if (reservation === 'duplicate') {
      return NextResponse.json({ received: true, duplicate: true });
    }
    if (reservation === 'in_progress') {
      // Pas de 2xx : si le traitement en cours échoue, Stripe doit pouvoir le relancer.
      return NextResponse.json({ error: 'Événement en cours de traitement.' }, { status: 409 });
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erreur idempotence';
    console.error('[Stripe webhook] Erreur reserve event:', message);
    return NextResponse.json({ error: 'Erreur interne webhook.' }, { status: 500 });
  }

  // Les pages admin mettent les lectures Stripe en cache : un nouvel événement les périme.
  invalidateAdminStripeCache();

  try {
    switch (event.type) {

      // ── Abonnement créé après un checkout réussi ──────────────────────────
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        const coproId = session.metadata?.copropriete_id;
        if (!coproId || !session.subscription) break;
        const copro = await findCopro(coproId, null);
        if (!copro) break;

        const subId = session.subscription as string;
        const applied = await applySubscription(copro, subId, { trialUsed: true });
        // Abonnement déjà remplacé ou terminé (événement tardif) : ni activation ni e-mail.
        if (!applied || (applied.plan !== 'actif' && applied.plan !== 'essai')) break;
        const subscriptionSnapshot = applied.snapshot;
        const periodEnd = subscriptionSnapshot.currentPeriodEnd;
        const subPlan = applied.plan;
        // GA4 purchase event (Measurement Protocol, best-effort)
        // client_id : GA4 cookie id passé depuis le browser via metadata Stripe.
        // Fallback sur supabase_user_id pour garantir l'attribution même sans cookie.
        const ga4ClientId =
          session.metadata?.ga_client_id ??
          (session.metadata?.supabase_user_id ? `supabase_${session.metadata.supabase_user_id}` : null) ??
          session.id;
        void sendGa4PurchaseEvent({
          transactionId: session.id,
          clientId: ga4ClientId,
          amountCents: session.amount_total,
          currency: session.currency ?? 'eur',
          planId: subscriptionSnapshot?.planId ?? session.metadata?.plan_id ?? null,
        });

        // Envoyer l'email de confirmation
        const userId = session.metadata?.supabase_user_id;
        if (userId) {
          const adminClient = createAdminClient();

          // Email de confirmation souscription
          try {
            const [{ data: coproData }, { data: { user: syndicUser } }] = await Promise.all([
              adminClient.from('coproprietes').select('nom').eq('id', coproId).maybeSingle(),
              adminClient.auth.admin.getUserById(userId),
            ]);
            const userEmail = syndicUser?.email;
            if (userEmail && coproData) {
              // Journalisé avant l'e-mail : un envoi en échec ne doit pas effacer l'événement.
              await logUserEvent(
                adminClient,
                userEmail,
                subPlan === 'essai' ? 'trial_started' : 'subscription_created',
                subPlan === 'essai'
                  ? `Essai démarré — ${coproData.nom}`
                  : `Abonnement activé — ${coproData.nom} (${getPlanLabel(session.metadata?.plan_id)})`,
                userId,
              );
              const prenom = (((syndicUser?.user_metadata?.prenom as string | undefined)?.trim()) ||
                (syndicUser?.user_metadata?.full_name as string | undefined)?.split(' ')[0]) ?? null;
              const emailParams: SubscriptionEmailParams = {
                prenom,
                coproprieteNom: coproData.nom,
                planLabel: getPlanLabel(session.metadata?.plan_id),
                periodEnd,
                dashboardUrl: `${SITE_URL}/dashboard`,
              };
              const [subject, html] = subPlan === 'essai'
                ? [buildTrialStartedSubject(coproData.nom), buildTrialStartedEmail(emailParams)]
                : [buildSubscriptionCreatedSubject(coproData.nom), buildSubscriptionCreatedEmail(emailParams)];
              await sendStripeEmail({
                to: userEmail,
                subject,
                html,
                context: 'checkout.session.completed',
                templateKey: subPlan === 'essai' ? 'subscription_trial_started' : 'subscription_created',
                coproprieteId: coproId,
                recipientUserId: userId,
                legalEventType: subPlan === 'essai' ? 'trial_started' : 'subscription_created',
                legalReference: subId ?? coproId,
                payload: { planId: session.metadata?.plan_id ?? null, planState: subPlan },
              });
            }
          } catch (e) {
            console.error('[Stripe webhook] Erreur email checkout:', e);
          }
        }
        break;
      }

      // ── Abonnement mis à jour (upgrade / downgrade / renouvellement) ──────
      case 'customer.subscription.updated': {
        const sub = event.data.object as unknown as Record<string, unknown>;
        const subMeta = (sub['metadata'] as Record<string, string>) ?? {};
        const copro = await findCopro(subMeta.copropriete_id, sub['customer'] as string | undefined);
        if (!copro) break;

        // La fin d'abonnement (journal, e-mail) est traitée par `customer.subscription.deleted`.
        const applied = await applySubscription(copro, sub['id'] as string, { skipEnded: true });
        if (!applied) break;
        const coproId = copro.id;
        const subscriptionSnapshot = applied.snapshot;
        const subStatus = subscriptionSnapshot.status;
        const plan = applied.plan;
        const periodEnd = subscriptionSnapshot.currentPeriodEnd;

        // Email : essai → payant ou renouvellement
        const prev = (event.data.previous_attributes ?? {}) as Record<string, unknown>;
        const isTrialToPaid = prev['status'] === 'trialing' && plan === 'actif';
        const isRenewal = prev['current_period_end'] !== undefined && plan === 'actif' && !isTrialToPaid;
        const isCancelScheduled = subscriptionSnapshot.cancelAtPeriodEnd && prev['cancel_at_period_end'] === false;
        const isPlanChanged = prev['items'] !== undefined && !isTrialToPaid;
        if (isTrialToPaid || isRenewal || isCancelScheduled || isPlanChanged) {
          try {
            const adminClient = createAdminClient();
            const { email, prenom, coproNom, userId } = await getSyndicInfoByCoproId(adminClient, coproId);
            if (email && coproNom) {
              // Priorité au planId issu des items Stripe (fiable après upgrade/downgrade),
              // fallback sur les métadonnées de l'abonnement.
              const resolvedPlanId = subscriptionSnapshot.planId ?? subMeta?.plan_id ?? null;
              if (isCancelScheduled) {
                await logUserEvent(adminClient, email, 'subscription_cancel_scheduled', `Résiliation programmée — ${coproNom}`, userId);
              } else if (isTrialToPaid) {
                await logUserEvent(adminClient, email, 'subscription_created', `Abonnement activé — ${coproNom} (${getPlanLabel(resolvedPlanId)})`, userId);
              } else if (isPlanChanged) {
                await logUserEvent(adminClient, email, 'subscription_plan_changed', `Plan modifié — ${coproNom} (${getPlanLabel(resolvedPlanId)})`, userId);
              }
              if (isTrialToPaid || isRenewal || isCancelScheduled) {
                const emailParams: SubscriptionEmailParams = {
                  prenom,
                  coproprieteNom: coproNom,
                  planLabel: getPlanLabel(resolvedPlanId),
                  periodEnd,
                  dashboardUrl: `${SITE_URL}/dashboard`,
                };
                const [subject, html] = isCancelScheduled
                  ? [buildCancelScheduledSubject(coproNom), buildCancelScheduledEmail(emailParams)]
                  : isTrialToPaid
                  ? [buildTrialToPaidSubject(coproNom), buildTrialToPaidEmail(emailParams)]
                  : [buildRenewalSubject(coproNom), buildRenewalEmail(emailParams)];
                const templateKey = isCancelScheduled
                  ? 'subscription_cancel_scheduled'
                  : isTrialToPaid
                  ? 'subscription_trial_to_paid'
                  : 'subscription_renewal';
                await sendStripeEmail({
                  to: email,
                  subject,
                  html,
                  context: 'customer.subscription.updated',
                  templateKey,
                  coproprieteId: coproId,
                  legalEventType: templateKey,
                  legalReference: sub['id'] as string,
                  payload: { planId: resolvedPlanId, status: subStatus },
                });
              }
            }
          } catch (e) {
            console.error('[Stripe webhook] Erreur email subscription update:', e);
          }
        }
        break;
      }

      // ── Abonnement résilié ────────────────────────────────────────────────
      // Stripe déclenche cet événement quand la période d'accès est terminée
      // (annulation immédiate ou en fin de période). On passe à 'resilie' pour
      // distinguer d'un compte qui n'a jamais souscrit ('inactif').
      case 'customer.subscription.deleted': {
        const sub = event.data.object as unknown as {
          id: string; customer: string; metadata: Record<string, string>;
        };
        // Fallback sur le client Stripe : abonnements sans copropriete_id dans les métadonnées
        const copro = await findCopro(sub.metadata?.copropriete_id, sub.customer);
        if (!copro) break;
        const applied = await applySubscription(copro, sub.id);
        if (!applied || (applied.plan !== 'resilie' && applied.plan !== 'inactif')) break;
        const coproId = copro.id;

        // Email : abonnement résilié
        try {
          const adminClient = createAdminClient();
          const { email, prenom, coproNom, userId } = await getSyndicInfoByCoproId(adminClient, coproId);
          if (email && coproNom) {
            // Distingue churn payant (a déjà eu subscription_created) vs essai abandonné
            const { count: paidCount } = await adminClient
              .from('user_events')
              .select('id', { count: 'exact', head: true })
              .eq('event_type', 'subscription_created')
              .eq('user_email', email.toLowerCase());
            const churnEventType = (paidCount ?? 0) > 0 ? 'subscription_cancelled' : 'trial_cancelled';

            await logUserEvent(
              adminClient,
              email,
              churnEventType,
              churnEventType === 'trial_cancelled'
                ? `Essai abandonné — ${coproNom}`
                : `Abonnement résilié — ${coproNom}`,
              userId,
            );

            const emailParams: SubscriptionEmailParams = {
              prenom,
              coproprieteNom: coproNom,
              planLabel: getPlanLabel(sub.metadata?.plan_id),
              periodEnd: null,
              dashboardUrl: `${SITE_URL}/abonnement`,
            };
            await sendStripeEmail({
              to: email,
              subject: buildCancelledSubject(coproNom),
              html: buildCancelledEmail(emailParams),
              context: 'customer.subscription.deleted',
              templateKey: 'subscription_cancelled',
              coproprieteId: coproId,
              legalEventType: 'subscription_cancelled',
              legalReference: sub.id,
              payload: { planId: sub.metadata?.plan_id ?? null },
            });
          }
        } catch (e) {
          console.error('[Stripe webhook] Erreur email cancelled:', e);
        }
        break;
      }

      // ── Client Stripe supprimé manuellement ──────────────────────────────
      case 'customer.deleted': {
        const customer = event.data.object as Stripe.Customer;
        const copro = await findCopro(null, customer.id);
        if (!copro) break;

        await syncCoproAddons(copro.id, null);
        // stripe_customer_id: null → updateCoproSubscription le persiste (undefined = ignorer)
        await updateCoproSubscription(copro.id, {
          stripe_customer_id: null,
          stripe_subscription_id: null,
          plan_id: null,
          plan: 'inactif',
          plan_period_end: null,
        });
        break;
      }

      // ── Paiement réussi ───────────────────────────────────────────────────
      case 'invoice.payment_succeeded': {
        const invoice = event.data.object as Stripe.Invoice;
        const customerId = invoice.customer as string;
        const adminClient = createAdminClient();
        const copro = await findCopro(null, customerId);
        if (!copro) break;

        try {
          const { email, coproNom, userId } = await getSyndicInfoByCoproId(adminClient, copro.id);
          if (email && coproNom) {
            await logUserEvent(adminClient, email, 'payment_succeeded', `Paiement réussi — ${coproNom}`, userId);
          }
        } catch (e) {
          console.error('[Stripe webhook] Erreur log payment_succeeded:', e);
        }
        break;
      }

      // ── Paiement échoué ───────────────────────────────────────────────────
      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        const customerId = invoice.customer as string;
        const adminClient = createAdminClient();
        const copro = await findCopro(null, customerId);
        if (!copro) break;

        const subscriptionId = getInvoiceSubscriptionId(invoice) ?? copro.stripe_subscription_id;
        if (subscriptionId) {
          if (copro.stripe_subscription_id && copro.stripe_subscription_id !== subscriptionId) break;
          // Événement tardif : le paiement a pu être régularisé, ou l'abonnement terminé, depuis.
          const subscription = await retrieveSubscription(subscriptionId);
          if (!subscription || isEndedSubscription(subscription.status)
            || subscription.status === 'active' || subscription.status === 'trialing') break;
        }
        const { error: pastDueError } = await adminClient
          .from('coproprietes')
          .update({ plan: 'passe_du' })
          .eq('id', copro.id);
        if (pastDueError) throw new Error(`[coproprietes] ${pastDueError.message}`);

        // Email : paiement échoué
        try {
          const { email, prenom, coproNom, userId } = await getSyndicInfoByCoproId(adminClient, copro.id);
          if (email && coproNom) {
            await logUserEvent(adminClient, email, 'payment_failed', `Paiement échoué — ${coproNom}`, userId);
            const emailParams: SubscriptionEmailParams = {
              prenom,
              coproprieteNom: coproNom,
              planLabel: getPlanLabel(copro.plan_id),
              periodEnd: null,
              dashboardUrl: `${SITE_URL}/abonnement`,
            };
            await sendStripeEmail({
              to: email,
              subject: buildPaymentFailedSubject(coproNom),
              html: buildPaymentFailedEmail(emailParams),
              context: 'invoice.payment_failed',
              templateKey: 'subscription_payment_failed',
              coproprieteId: copro.id,
              legalEventType: 'payment_failed',
              legalReference: invoice.id,
              payload: { customerId },
            });
          }
        } catch (e) {
          console.error('[Stripe webhook] Erreur email payment_failed:', e);
        }
        break;
      }
    }
    await markStripeWebhookEvent(event.id, 'processed');
    return NextResponse.json({ received: true });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : 'Erreur traitement inconnue';
    console.error('[Stripe webhook] Erreur traitement:', e);

    try {
      await markStripeWebhookEvent(event.id, 'failed', message);
    } catch (markError) {
      console.error('[Stripe webhook] Erreur marquage failed:', markError);
    }

    return NextResponse.json({ error: 'Traitement webhook échoué.' }, { status: 500 });
  }
}
