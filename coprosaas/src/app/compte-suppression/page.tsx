// Écran d'un compte en attente de suppression : réactivation ou déconnexion.
import { redirect } from 'next/navigation';
import { formatDateFR } from '@/lib/emails/base';
import { getPendingDeletion } from '@/lib/pending-deletion';
import { createClient } from '@/lib/supabase/server';

export const metadata = { title: 'Compte en cours de suppression', robots: { index: false } };

export default async function CompteSuppressionPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const supabase = await createClient();
  // getUser() lit l'état réel du compte, pas celui figé dans le jeton.
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const pending = getPendingDeletion(user.app_metadata);
  if (!pending) redirect('/api/user/pending-deletion');

  const { error } = await searchParams;

  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
      <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <h1 className="text-lg font-bold text-gray-900">Votre compte est en cours de suppression</h1>
        <p className="mt-3 text-sm leading-6 text-gray-600">
          Le compte <strong>{user.email}</strong> et vos données personnelles seront définitivement supprimés le{' '}
          <strong>{formatDateFR(pending.scheduled_for)}</strong>.
        </p>
        <p className="mt-2 text-sm leading-6 text-gray-600">
          Jusqu&apos;à cette date, vous pouvez le réactiver et retrouver vos copropriétés. Si la période d&apos;abonnement
          payée est terminée, il faudra vous réabonner.
        </p>

        {error && (
          <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            La réactivation a échoué. Réessayez ou contactez le support.
          </p>
        )}

        <form method="post" action="/api/user/pending-deletion" className="mt-6 flex flex-col gap-3">
          <button type="submit" name="intent" value="reactivate" className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700">
            Réactiver mon compte
          </button>
          <button type="submit" name="intent" value="logout" className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
            Me déconnecter
          </button>
        </form>
      </div>
    </main>
  );
}
