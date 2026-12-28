// Compte en attente de suppression.
// POST (formulaire) intent=reactivate | logout — actions de l'écran /compte-suppression.
// GET — rafraîchit le jeton d'une session restée en retard sur une réactivation faite ailleurs.
import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { reactivateAccount } from '@/lib/delete-account';
import { getPendingDeletion } from '@/lib/pending-deletion';
import { logEventForEmail } from '@/lib/user-event-log';

const redirectTo = (request: NextRequest, path: string) => NextResponse.redirect(new URL(path, request.url), 303);

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { error } = await supabase.auth.refreshSession();
  return redirectTo(request, error ? '/login' : '/dashboard');
}

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return redirectTo(request, '/login');

  const intent = (await request.formData()).get('intent');
  if (intent === 'logout') {
    // 'local' : ne pas fermer les autres sessions (notamment depuis une session de support).
    await supabase.auth.signOut({ scope: 'local' });
    return redirectTo(request, '/login');
  }

  const pending = getPendingDeletion(user.app_metadata);
  if (intent !== 'reactivate' || !pending) return redirectTo(request, '/dashboard');

  const result = await reactivateAccount(createAdminClient(), user.id, pending);
  if (!result.ok) {
    console.error('[pending-deletion] Réactivation impossible', user.id, result.error);
    return redirectTo(request, '/compte-suppression?error=1');
  }

  if (user.email) {
    await logEventForEmail({
      email: user.email,
      userId: user.id,
      eventType: 'account_deletion_cancelled',
      label: 'Compte réactivé avant suppression',
    });
  }
  await supabase.auth.refreshSession();
  return redirectTo(request, '/dashboard');
}
