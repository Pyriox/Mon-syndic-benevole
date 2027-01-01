import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { createAdminClient } from '@/lib/supabase/admin';
import { rateLimit } from '@/lib/rate-limit';
import { listLiveSubscriptions } from '@/lib/stripe-subscriptions';
import { syncCoproAddonsFromSnapshot } from '@/lib/stripe-addon-management';
import { moveDocumentFolders } from '@/lib/transfer-document-folders';
import { invalidateLayoutCache } from '@/lib/cached-queries';
import type Stripe from 'stripe';

function blockingMessage(subscription: Stripe.Subscription): string {
  if (subscription.status === 'past_due' || subscription.status === 'unpaid') {
    return 'Transfert impossible : un paiement de l’abonnement est en attente. Régularisez-le et résiliez l’abonnement depuis Abonnement, ou contactez le support.';
  }
  const end = subscription.items?.data?.[0]?.current_period_end;
  if (subscription.cancel_at_period_end && end) {
    const date = new Date(end * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' });
    return `Transfert impossible pour l’instant : l’abonnement reste actif jusqu’au ${date}. Le transfert sera possible ensuite (ou contactez le support pour une résiliation immédiate).`;
  }
  return 'Transfert impossible : un abonnement est en cours et continuerait d’être prélevé sur votre moyen de paiement. Résiliez-le depuis Abonnement → Gérer, puis transférez une fois la période terminée (ou contactez le support).';
}

function makeSupabase(cookieStore: Awaited<ReturnType<typeof cookies>>) {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (toSet) => { try { toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options)); } catch { /* lecture seule */ } },
      },
    }
  );
}

// POST /api/coproprietes/[id]/transferer-syndic
// Body : { email: string, password: string }
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: coproprieteId } = await params;
  const cookieStore = await cookies();
  const supabase = makeSupabase(cookieStore);

  // Vérifier que l'utilisateur connecté est bien le syndic actuel
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Non autorisé' }, { status: 401 });

  if (!await rateLimit(`transfer-syndic:${user.id}`, 5, 10 * 60_000)) {
    return NextResponse.json({ error: 'Trop de tentatives. Réessayez dans 10 minutes.' }, { status: 429 });
  }

  const body = await request.json().catch(() => null) as { email?: unknown; password?: unknown } | null;
  const email = typeof body?.email === 'string' ? body.email.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!email || !password) {
    return NextResponse.json({ error: 'Email et mot de passe requis' }, { status: 400 });
  }

  // Ré-authentification : une session volée ne suffit pas à céder une copropriété
  const { error: passwordError } = await supabase.auth.signInWithPassword({
    email: user.email ?? '',
    password,
  });
  if (passwordError) {
    return NextResponse.json({ error: 'Mot de passe incorrect.' }, { status: 401 });
  }

  // Vérifier que la copropriété appartient bien à l'utilisateur connecté
  const { data: copro } = await supabase
    .from('coproprietes')
    .select('id, nom, syndic_id, stripe_customer_id, stripe_subscription_id')
    .eq('id', coproprieteId)
    .eq('syndic_id', user.id)
    .single();

  if (!copro) {
    return NextResponse.json({ error: 'Copropriété introuvable ou accès refusé' }, { status: 403 });
  }

  // Un abonnement en cours continuerait de débiter l'ancien syndic : transfert refusé.
  try {
    const live = await listLiveSubscriptions(copro.stripe_customer_id, copro.stripe_subscription_id);
    if (live.length > 0) {
      return NextResponse.json({ error: blockingMessage(live[0]), code: 'active_subscription' }, { status: 409 });
    }
  } catch (err) {
    console.error('[transferer-syndic] Vérification Stripe impossible', err);
    return NextResponse.json({ error: 'Impossible de vérifier votre abonnement. Réessayez dans quelques instants.' }, { status: 503 });
  }

  // Rechercher le nouveau syndic par email via une fonction SQL dédiée
  // (getUserByEmail n'est pas disponible dans @supabase/supabase-js v2)
  const admin = createAdminClient();
  const { data: targetUserId } = await admin.rpc('find_auth_user_id_by_email', {
    user_email: email.toLowerCase().trim(),
  });

  if (!targetUserId) {
    return NextResponse.json({ error: "Aucun compte trouvé pour cet email. Le nouveau syndic doit d'abord créer un compte." }, { status: 404 });
  }

  const { data: targetUserData } = await admin.auth.admin.getUserById(targetUserId as string);
  const newSyndicUser = targetUserData?.user ?? null;

  if (!newSyndicUser) {
    return NextResponse.json({ error: "Aucun compte trouvé pour cet email. Le nouveau syndic doit d'abord créer un compte." }, { status: 404 });
  }

  if (newSyndicUser.id === user.id) {
    return NextResponse.json({ error: 'Vous êtes déjà le syndic de cette copropriété' }, { status: 400 });
  }

  // Les documents suivent la copropriété : leurs dossiers passent chez le nouveau syndic
  let undoFolders: () => Promise<void>;
  try {
    undoFolders = await moveDocumentFolders(admin, coproprieteId, user.id, newSyndicUser.id);
  } catch (err) {
    console.error('[transferer-syndic] Dossiers:', err);
    return NextResponse.json({ error: 'Les documents n’ont pas pu être transférés. Rien n’a été modifié, réessayez.' }, { status: 500 });
  }

  // Le client Stripe reste celui de l'ancien syndic : il est détaché de la copropriété.
  const { data: updated, error: updateError } = await admin
    .from('coproprietes')
    .update({
      syndic_id: newSyndicUser.id,
      stripe_customer_id: null,
      stripe_subscription_id: null,
      plan_cancel_at_period_end: false,
      ...(copro.stripe_subscription_id ? { plan: 'resilie', plan_id: null, plan_period_end: null } : {}),
    })
    .eq('id', coproprieteId)
    .eq('syndic_id', user.id)
    .select('id');

  if (updateError || !updated?.length) {
    console.error('[transferer-syndic] DB error:', updateError?.message);
    await undoFolders();
    return NextResponse.json({ error: 'Une erreur est survenue lors du transfert.' }, { status: 500 });
  }

  if (copro.stripe_subscription_id) {
    await syncCoproAddonsFromSnapshot(coproprieteId, null)
      .catch((err) => console.error('[transferer-syndic] Options non réinitialisées', err));
  }
  invalidateLayoutCache(user.id);
  invalidateLayoutCache(newSyndicUser.id);

  return NextResponse.json({
    success: true,
    newSyndicName: newSyndicUser.user_metadata?.full_name ?? email,
  });
}
