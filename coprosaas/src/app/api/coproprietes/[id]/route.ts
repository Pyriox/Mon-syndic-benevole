import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { deleteCoproprieteData } from '@/lib/delete-copropriete-data';
import { rateLimit } from '@/lib/rate-limit';
import { getStripe } from '@/lib/stripe';

export const maxDuration = 60;

const ENDED_STATUSES = ['canceled', 'incomplete_expired'];
const isMissing = (err: unknown) => (err as { code?: string } | null)?.code === 'resource_missing';

/** Vrai si un abonnement peut encore facturer : ni terminé, ni en cours de résiliation. */
async function hasBillingSubscription(customerId: string | null, subscriptionId: string | null) {
  if (!customerId && !subscriptionId) return false;
  const stripe = getStripe();
  // Chaque copropriété a son propre client Stripe. L'identifiant en base couvre les fiches incomplètes.
  const lookups = await Promise.all([
    customerId
      ? stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 })
        .then((page) => page.data)
        .catch((err) => { if (isMissing(err)) return []; throw err; })
      : [],
    subscriptionId
      ? stripe.subscriptions.retrieve(subscriptionId)
        .then((subscription) => [subscription])
        .catch((err) => { if (isMissing(err)) return []; throw err; })
      : [],
  ]);
  return lookups.flat().some((subscription) => (
    !ENDED_STATUSES.includes(subscription.status) && !subscription.cancel_at_period_end && !subscription.cancel_at
  ));
}

// DELETE /api/coproprietes/[id]
// Body : { password: string }
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Non autorisé' }, { status: 401 });

  if (!await rateLimit(`delete-copro:${user.id}`, 5, 10 * 60_000)) {
    return NextResponse.json({ error: 'Trop de tentatives. Réessayez dans 10 minutes.' }, { status: 429 });
  }

  const body = await request.json().catch(() => null) as { password?: unknown } | null;
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!password) return NextResponse.json({ error: 'Mot de passe requis' }, { status: 400 });

  // Ré-authentification : une session volée ne suffit pas à détruire une copropriété
  const { error: passwordError } = await supabase.auth.signInWithPassword({ email: user.email ?? '', password });
  if (passwordError) return NextResponse.json({ error: 'Mot de passe incorrect.' }, { status: 401 });

  const admin = createAdminClient();
  const { data: copro } = await admin
    .from('coproprietes')
    .select('id, stripe_customer_id, stripe_subscription_id')
    .eq('id', id)
    .eq('syndic_id', user.id)
    .maybeSingle();
  if (!copro) return NextResponse.json({ error: 'Copropriété introuvable' }, { status: 404 });

  // Supprimer ne résilie rien : sans ce blocage, le prélèvement continuerait sur une copropriété disparue.
  try {
    if (await hasBillingSubscription(copro.stripe_customer_id, copro.stripe_subscription_id)) {
      return NextResponse.json(
        { error: 'Cette copropriété a un abonnement en cours. Résiliez-le d’abord, puis recommencez.', code: 'active_subscription' },
        { status: 409 },
      );
    }
  } catch (err) {
    console.error('[coproprietes/delete] Vérification Stripe impossible', err);
    return NextResponse.json({ error: 'Impossible de vérifier votre abonnement. Réessayez dans quelques instants.' }, { status: 503 });
  }

  const result = await deleteCoproprieteData(admin, id);
  if (!result.ok) {
    console.error('[coproprietes/delete]', result.error);
    return NextResponse.json({ error: 'La suppression est incomplète. Réessayez dans quelques instants.' }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
