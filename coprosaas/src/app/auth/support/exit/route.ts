// POST /auth/support/exit — ferme la session de support, sans toucher aux sessions de l'utilisateur.
import { type NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import { getSupportSession, SUPPORT_COOKIE } from '@/lib/support-session';
import { logAdminAction } from '@/lib/user-event-log';

export async function POST(request: NextRequest) {
  const home = () => NextResponse.redirect(new URL('/dashboard', request.url), 303);

  // Une session normale n'est jamais déconnectée par cette route.
  const support = await getSupportSession();
  if (!support) return home();

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  // 'local' : la déconnexion globale par défaut fermerait aussi les sessions de l'utilisateur.
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) {
    console.error('[auth/support] signOut error:', error.message);
    return home();
  }

  await logAdminAction({
    adminEmail: support.adminEmail,
    userId: support.adminId,
    eventType: 'admin_impersonation_closed',
    label: `Session de support fermée — ${user?.email ?? ''}`,
    metadata: user ? { targetUserId: user.id } : {},
  });
  (await cookies()).delete(SUPPORT_COOKIE);

  return NextResponse.redirect(new URL('/login', request.url), 303);
}
