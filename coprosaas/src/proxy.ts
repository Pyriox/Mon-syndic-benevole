// ============================================================
// Proxy Next.js — Protection des routes authentifiees
// Tout acces a /dashboard/* et les modules necessite une session active
// ============================================================
import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { isAdminUser } from '@/lib/admin-config';
import { getPendingDeletion } from '@/lib/pending-deletion';

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  // Creation du client Supabase dans le proxy (avec gestion des cookies)
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          // Met a jour les cookies dans la requete et la reponse
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // getClaims() vérifie le JWT localement (clés asymétriques) et rafraîchit les cookies si besoin,
  // sans aller-retour réseau vers Supabase Auth à chaque navigation ou préchargement de lien.
  const { data: claimsData } = await supabase.auth.getClaims();
  const user = claimsData?.claims?.sub ? { id: claimsData.claims.sub } : null;

  const pathname = request.nextUrl.pathname;

  // Compte en attente de suppression : seul l'écran de réactivation reste accessible.
  const pendingDeletion = user && getPendingDeletion(claimsData?.claims?.app_metadata);

  // Route /admin : reservee exclusivement a l'administrateur
  if (pathname.startsWith('/admin')) {
    if (!user) {
      const url = request.nextUrl.clone();
      url.pathname = '/login';
      return NextResponse.redirect(url);
    }
    if (!(await isAdminUser(user.id, supabase))) {
      const url = request.nextUrl.clone();
      url.pathname = '/dashboard';
      return NextResponse.redirect(url);
    }
  }

  // Routes protegees : redirige vers /login si non connecte
  const protectedRoutes = [
    '/dashboard',
    '/coproprietes',
    '/coproprietaires',
    '/depenses',
    '/regularisation',
    '/appels-de-fonds',
    '/documents',
    '/assemblees',
    '/incidents',
    '/lots',
    '/profil',
    '/abonnement',
    '/aide',
  ];

  const isProtected = protectedRoutes.some((route) => pathname.startsWith(route));

  if (pendingDeletion && (isProtected || pathname.startsWith('/admin'))) {
    const url = request.nextUrl.clone();
    url.pathname = '/compte-suppression';
    return NextResponse.redirect(url);
  }

  if (isProtected && !user) {
    // Redirige vers la page de connexion
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }

  // Si deja connecte et tente d'acceder au login/register, redirige vers le dashboard.
  // Exception : on laisse passer /register?token=... pour permettre l'acceptation
  // d'une invitation copropriétaire par un compte déjà existant.
  const isInvitationRegister = pathname === '/register' && request.nextUrl.searchParams.has('token');
  const isAuthEntryPage = pathname === '/login' || (pathname === '/register' && !isInvitationRegister);

  if (isAuthEntryPage && user) {
    const url = request.nextUrl.clone();
    url.pathname = '/dashboard';
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}

// Definit les routes sur lesquelles le proxy s'execute
// On exclut volontairement la landing page et les assets statiques pour eviter
// un aller-retour reseau vers Supabase sur chaque requete publique.
export const config = {
  matcher: [
    '/dashboard/:path*',
    '/coproprietes/:path*',
    '/coproprietaires/:path*',
    '/depenses/:path*',
    '/regularisation/:path*',
    '/appels-de-fonds/:path*',
    '/documents/:path*',
    '/assemblees/:path*',
    '/incidents/:path*',
    '/lots/:path*',
    '/profil/:path*',
    '/abonnement/:path*',
    '/aide/:path*',
    '/compte-suppression',
    '/admin/:path*',
    '/login',
    '/register',
    '/reset-password',
  ],
};