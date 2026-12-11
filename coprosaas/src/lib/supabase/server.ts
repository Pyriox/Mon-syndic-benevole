// ============================================================
// Client Supabase côté serveur (Server Components, Server Actions, Route Handlers)
// Utilise createServerClient de @supabase/ssr avec les cookies Next.js
// ============================================================
import { cache } from 'react';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

/**
 * Crée un client Supabase pour l'utilisation côté serveur.
 * Wrappé avec React cache() pour dédupliquer les appels dans le même arbre de rendu :
 * layout.tsx + page.tsx partagent la même instance → 1 seul appel auth.getUser() par request.
 */
export const createClient = cache(async () => {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // setAll peut échouer dans les Server Components (lecture seule)
            // Ignoré car le middleware gère le rafraîchissement des sessions
          }
        },
      },
    }
  );
});

export type AuthUser = {
  id: string;
  email: string | undefined;
  user_metadata: Record<string, unknown>;
};

/**
 * Retourne l'utilisateur authentifié courant (lecture seule).
 * Wrappé avec React cache() : layout + pages partagent un seul calcul par request.
 * getClaims() vérifie le JWT localement (clés asymétriques) sans appel réseau ; un compte
 * suspendu garde donc l'accès en lecture jusqu'à expiration du jeton. Les actions
 * sensibles (écritures, API) continuent d'utiliser auth.getUser().
 */
export const getAuthUser = cache(async (): Promise<AuthUser | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims?.sub) return null;

  return {
    id: claims.sub,
    email: claims.email,
    user_metadata: (claims.user_metadata ?? {}) as Record<string, unknown>,
  };
});
