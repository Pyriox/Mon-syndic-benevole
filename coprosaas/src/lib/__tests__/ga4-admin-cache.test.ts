import { describe, expect, it, vi } from 'vitest';

const fetchGa4 = vi.fn();

vi.mock('server-only', () => ({}));
vi.mock('@/lib/ga4-admin', () => ({ getGa4AdminAnalytics: fetchGa4 }));
vi.mock('next/cache', () => ({
  revalidateTag: vi.fn(),
  // Comme Next : seule une valeur rendue est conservée, pas une erreur.
  unstable_cache: (read: () => Promise<unknown>) => {
    let cached: unknown;
    return async () => (cached ??= await read());
  },
}));

describe('getCachedGa4AdminAnalytics', () => {
  it('rend un échec sans le mettre en cache, puis conserve la première réussite', async () => {
    fetchGa4
      .mockResolvedValueOnce({ error: 'quota' })
      .mockResolvedValue({ error: null, propertyId: '1' });
    const { getCachedGa4AdminAnalytics } = await import('../ga4-admin-cache');

    expect(await getCachedGa4AdminAnalytics()).toEqual({ error: 'quota' });
    expect(await getCachedGa4AdminAnalytics()).toEqual({ error: null, propertyId: '1' });
    await getCachedGa4AdminAnalytics();
    expect(fetchGa4).toHaveBeenCalledTimes(2);
  });
});
