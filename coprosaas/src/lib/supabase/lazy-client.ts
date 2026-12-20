// ============================================================
// Client Supabase navigateur chargé à la demande
//
// @supabase/supabase-js pèse ~250 Ko : l'importer statiquement l'embarque dans le JS
// initial de chaque page qui contient un composant d'actions. Ce client expose la même
// API asynchrone (from/auth/storage/rpc…) mais ne charge la bibliothèque qu'au premier
// `await` d'une requête, c'est-à-dire à la première action de l'utilisateur.
//
// Limite : les méthodes synchrones (auth.onAuthStateChange, channel…) ne sont pas
// supportées — utiliser '@/lib/supabase/client' pour celles-ci.
// ============================================================
import type { SupabaseClient } from '@supabase/supabase-js';

type Step = { prop: string | symbol } | { args: unknown[] };

let clientModule: Promise<typeof import('./client')> | undefined;

async function replay(steps: Step[]): Promise<unknown> {
  clientModule ??= import('./client');
  const { createClient } = await clientModule;
  let current: unknown = createClient();
  let owner: unknown;

  for (const step of steps) {
    if ('prop' in step) {
      owner = current;
      current = (current as Record<string | symbol, unknown>)[step.prop];
    } else {
      current = (current as (...args: unknown[]) => unknown).apply(owner, step.args);
      owner = undefined;
    }
  }

  return current;
}

function record(steps: Step[]): unknown {
  return new Proxy(function recorded() {}, {
    get(_target, prop) {
      if (prop === 'then') {
        return (
          onFulfilled?: (value: unknown) => unknown,
          onRejected?: (reason: unknown) => unknown,
        ) => replay(steps).then(onFulfilled, onRejected);
      }
      return record([...steps, { prop }]);
    },
    apply(_target, _thisArg, args) {
      return record([...steps, { args }]);
    },
  });
}

const lazyClient = record([]) as SupabaseClient;

export function createClient(): SupabaseClient {
  return lazyClient;
}
