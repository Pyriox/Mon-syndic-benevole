import 'server-only';

import { revalidateTag, unstable_cache } from 'next/cache';
import { getGa4AdminAnalytics, type Ga4AdminAnalytics } from '@/lib/ga4-admin';

// Une lecture GA4 coûte un jeton et 8 rapports, pour des données qui ont déjà du retard.
const GA4_TAG = 'admin-ga4';

class Ga4Failure extends Error {
  constructor(readonly result: Ga4AdminAnalytics) {
    super(result.error ?? 'GA4');
  }
}

// Lever l'échec l'empêche d'entrer dans le cache : l'appel suivant réessaie.
const readGa4 = unstable_cache(
  async () => {
    const result = await getGa4AdminAnalytics();
    if (result.error) throw new Ga4Failure(result);
    return result;
  },
  ['admin-ga4'],
  { revalidate: 900, tags: [GA4_TAG] },
);

export async function getCachedGa4AdminAnalytics(): Promise<Ga4AdminAnalytics> {
  try {
    return await readGa4();
  } catch (error) {
    if (error instanceof Ga4Failure) return error.result;
    throw error;
  }
}

export function invalidateGa4Cache(): void {
  revalidateTag(GA4_TAG, { expire: 0 });
}
