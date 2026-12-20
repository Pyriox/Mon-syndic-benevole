import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryResult = { data: [{ id: 'lot-1' }], error: null };
const eq = vi.fn(async () => queryResult);
const select = vi.fn(() => ({ eq }));
const from = vi.fn(() => ({ select }));
const getUser = vi.fn(async () => ({ data: { user: { id: 'user-1' } } }));
const clientFactory = vi.fn(() => ({ from, auth: { getUser } }));

vi.mock('./client', () => ({ createClient: clientFactory }));

describe('lazy supabase client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('ne charge pas le client avant le premier await', async () => {
    const { createClient } = await import('./lazy-client');

    const pending = createClient().from('lots').select('id').eq('copropriete_id', 'copro-1');

    expect(from).not.toHaveBeenCalled();
    await expect(pending).resolves.toEqual(queryResult);
    expect(from).toHaveBeenCalledWith('lots');
    expect(select).toHaveBeenCalledWith('id');
    expect(eq).toHaveBeenCalledWith('copropriete_id', 'copro-1');
  });

  it('conserve le contexte des méthodes imbriquées (auth.getUser)', async () => {
    const { createClient } = await import('./lazy-client');

    await expect(createClient().auth.getUser()).resolves.toEqual({ data: { user: { id: 'user-1' } } });
  });
});
