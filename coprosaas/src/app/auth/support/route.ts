// GET /auth/support?t=… — ouvre une session de support à partir d'un lien généré dans l'admin.
import { type NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { createAdminClient } from '@/lib/supabase/admin';
import { isAdminUser } from '@/lib/admin-config';
import { getClientIp } from '@/lib/rate-limit';
import { openSupportLink, sealSupportSession, SUPPORT_COOKIE } from '@/lib/support-session';
import { logAdminAction } from '@/lib/user-event-log';

export async function GET(request: NextRequest) {
  const invalid = () => NextResponse.redirect(new URL('/login?error=lien_invalide', request.url));

  const link = openSupportLink(request.nextUrl.searchParams.get('t') ?? '');
  if (!link) return invalid();

  // Les droits ont pu changer depuis la génération du lien.
  const admin = createAdminClient();
  if (!(await isAdminUser(link.adminId, admin)) || (await isAdminUser(link.targetUserId, admin))) {
    return invalid();
  }

  const response = NextResponse.redirect(new URL('/dashboard', request.url));
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet) => {
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  const { data, error } = await supabase.auth.verifyOtp({ type: 'magiclink', token_hash: link.tokenHash });
  if (error || !data.session || data.user?.id !== link.targetUserId) {
    if (error) console.error('[auth/support] verifyOtp error:', error.message);
    return invalid();
  }

  // Sans identifiant de session, impossible de marquer la session : on ne l'ouvre pas.
  const { data: claimsData } = await supabase.auth.getClaims(data.session.access_token);
  const sessionId = claimsData?.claims?.session_id;
  if (!sessionId) {
    await supabase.auth.signOut({ scope: 'local' });
    return invalid();
  }

  response.cookies.set(
    SUPPORT_COOKIE,
    sealSupportSession({ sessionId, adminId: link.adminId, adminEmail: link.adminEmail }),
    {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      // Aussi longtemps que les cookies de session Supabase : le marquage ne doit pas expirer avant eux.
      maxAge: 400 * 24 * 60 * 60,
    },
  );

  await logAdminAction({
    adminEmail: link.adminEmail,
    userId: link.adminId,
    eventType: 'admin_impersonation_opened',
    label: `Session de support ouverte — ${data.user.email ?? link.targetUserId}`,
    severity: 'warning',
    metadata: { targetUserId: link.targetUserId, ip: getClientIp(request) },
  });

  return response;
}
