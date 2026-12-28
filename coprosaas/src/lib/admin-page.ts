import { cache } from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isAdminUser } from '@/lib/admin-config';

/**
 * Garde d'accès des pages et du layout /admin (en plus du proxy).
 * Mémorisée par requête : layout et page partagent une seule vérification.
 */
export const requireAdminPage = cache(async () => {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');
  const admin = createAdminClient();
  if (!(await isAdminUser(user.id, admin))) redirect('/dashboard');
  return { user, admin };
});
