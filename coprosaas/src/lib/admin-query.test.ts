import { describe, expect, it, vi } from 'vitest';
import { selectAll } from './admin-query';

describe('selectAll', () => {
  it('pagine jusqu’à épuisement des lignes', async () => {
    const page = vi.fn(async (from: number, to: number) => ({
      data: Array.from({ length: Math.max(0, Math.min(to + 1, 2500) - from) }, (_, i) => from + i),
      error: null,
    }));
    const { data, error } = await selectAll<number>(page);
    expect(error).toBeNull();
    expect(data).toHaveLength(2500);
    expect(page).toHaveBeenCalledTimes(3);
  });

  it('remonte l’erreur avec les lignes déjà lues', async () => {
    const page = vi.fn()
      .mockResolvedValueOnce({ data: Array.from({ length: 1000 }, (_, i) => i), error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    const result = await selectAll<number>(page);
    expect(result.error?.message).toBe('boom');
    expect(result.data).toHaveLength(1000);
  });
});
