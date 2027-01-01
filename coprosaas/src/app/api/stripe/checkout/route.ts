// POST /api/stripe/checkout
// Crée une Checkout Session Stripe et retourne l'URL de paiement
// Un abonnement Stripe = une copropriété (pas un utilisateur)
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { stripe, STRIPE_PRICES } from '@/lib/stripe';
import { findCoproCustomerId, isForeignCustomer, isMissingStripeResource, listLiveSubscriptions } from '@/lib/stripe-subscriptions';
import { rateLimit } from '@/lib/rate-limit';

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });

    // Rate limiting : 10 tentatives de checkout par utilisateur par minute
    if (!await rateLimit(`stripe-checkout:${user.id}`, 10, 60_000)) {
      return NextResponse.json({ error: 'Trop de tentatives. Réessayez dans une minute.' }, { status: 429 });
    }

    const { planId, coproprieteid, gaClientId } = await req.json() as {
      planId: 'essentiel' | 'confort' | 'illimite';
      coproprieteid: string;
      gaClientId?: string | null;
    };

    // Validation runtime du planId
    const VALID_PLANS = ['essentiel', 'confort', 'illimite'] as const;
    if (!planId || !VALID_PLANS.includes(planId as typeof VALID_PLANS[number])) {
      return NextResponse.json({ error: 'Plan invalide.' }, { status: 400 });
    }

    if (!coproprieteid) {
      return NextResponse.json({ error: 'Copropriété manquante.' }, { status: 400 });
    }

    const priceId = STRIPE_PRICES[planId];
    if (!priceId || priceId.startsWith('price_REMPLACER') || priceId === '') {
      return NextResponse.json({ error: 'Plan invalide ou Stripe non configuré.' }, { status: 400 });
    }

    // Vérifier que la copropriété appartient bien à cet utilisateur
    const { data: copro, error: coproError } = await supabase
      .from('coproprietes')
      .select('id, nom, stripe_customer_id, stripe_subscription_id, trial_used')
      .eq('id', coproprieteid)
      .eq('syndic_id', user.id)
      .single();

    if (!copro || coproError) {
      return NextResponse.json({ error: 'Copropriété introuvable.' }, { status: 404 });
    }

    // Deux onglets : une seule ouverture de paiement à la fois par copropriété
    if (!await rateLimit(`stripe-checkout-lock:${coproprieteid}`, 1, 5_000)) {
      return NextResponse.json({ error: 'Un paiement est déjà en cours d’ouverture. Patientez quelques secondes.' }, { status: 429 });
    }

    // L'essai gratuit est accordé une fois par copropriété
    const trialAlreadyUsed = copro.trial_used === true;

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://www.mon-syndic-benevole.fr';

    // Créer ou récupérer le customer Stripe propre à cette copropriété
    let customerId: string | null = null;

    const createBrandNewCustomer = async () => {
      const customer = await stripe.customers.create({
        email: user.email,
        name: copro.nom,
        preferred_locales: ['fr'],
        metadata: { supabase_user_id: user.id, copropriete_id: coproprieteid },
      });
      return customer.id;
    };

    if (copro.stripe_customer_id) {
      // Vérifier que le customer existe toujours dans Stripe
      try {
        const existing = await stripe.customers.retrieve(copro.stripe_customer_id);
        if (!(existing as { deleted?: boolean }).deleted && !isForeignCustomer(existing, user.id)) {
          customerId = existing.id;
        }
      } catch (err) {
        if (!isMissingStripeResource(err)) throw err;
      }
    } else {
      customerId = await findCoproCustomerId(coproprieteid, user.id);
    }
    customerId ??= await createBrandNewCustomer();

    // Persister immédiatement le stripe_customer_id en base pour que doStripeSync
    // puisse le retrouver directement (sans passer par la recherche Stripe qui a un délai)
    if (customerId !== copro.stripe_customer_id) {
      const adminClient = createAdminClient();
      const { error: persistError } = await adminClient
        .from('coproprietes')
        .update({ stripe_customer_id: customerId })
        .eq('id', coproprieteid);
      if (persistError) throw new Error(persistError.message);
    }

    // Les paiements ouverts ailleurs sont fermés, puis on vérifie chez Stripe qu'aucun abonnement
    // n'est vivant (la base peut être en retard d'un webhook, dans les deux sens).
    const openSessions = await stripe.checkout.sessions.list({ customer: customerId, status: 'open', limit: 100 });
    await Promise.all(openSessions.data.map((open) => stripe.checkout.sessions.expire(open.id).catch(() => undefined)));

    const live = await listLiveSubscriptions(customerId, copro.stripe_subscription_id);
    if (live.length > 0) {
      return NextResponse.json({ error: 'Cette copropriété possède déjà un abonnement. Utilisez le portail pour le modifier.' }, { status: 409 });
    }

    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: 'subscription',
      // Pas de payment_method_types → mode automatique : Stripe affiche toutes les méthodes
      // activées dans le dashboard (carte, SEPA, Apple Pay, Google Pay, Link, virement…)
      // 'always' : exige la saisie d'un moyen de paiement même pendant l'essai gratuit (facture 0€)
      payment_method_collection: 'always',
      line_items: [{ price: priceId, quantity: 1 }],
      metadata: {
        supabase_user_id: user.id,
        copropriete_id: coproprieteid,
        plan_id: planId,
        ...(gaClientId ? { ga_client_id: gaClientId } : {}),
      },
      client_reference_id: user.id,
      success_url: `${siteUrl}/abonnement?success=1&coproId=${coproprieteid}`,
      cancel_url:  `${siteUrl}/abonnement?canceled=1`,
      locale: 'fr',
      billing_address_collection: 'required',
      customer_update: {
        address: 'auto',
        name: 'auto',
      },
      allow_promotion_codes: true,
      payment_method_options: {
        sepa_debit: {
          mandate_options: {},
        },
      },
      subscription_data: {
        // Pas d'essai si cette copropriété en a déjà bénéficié (réabonnement après résiliation)
        ...(trialAlreadyUsed ? {} : { trial_period_days: 14 }),
        metadata: {
          supabase_user_id: user.id,
          copropriete_id: coproprieteid,
          plan_id: planId,
        },
      },
    });

    if (user.email) {
      try {
        const adminClient = createAdminClient();
        await adminClient.from('user_events').insert({
          user_id: user.id,
          user_email: user.email.toLowerCase(),
          event_type: 'begin_checkout',
          label: `Checkout démarré — ${copro.nom} (${planId}) — ${new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })}`,
          copropriete_id: coproprieteid,
        });
      } catch (logError) {
        console.error('[stripe/checkout] begin_checkout log error:', logError);
      }
    }

    return NextResponse.json({ url: session.url });
  } catch (err: unknown) {
    console.error('[stripe/checkout]', err instanceof Error ? err.message : 'Erreur interne');
    return NextResponse.json({ error: 'Impossible de démarrer le paiement. Réessayez.' }, { status: 500 });
  }
}
