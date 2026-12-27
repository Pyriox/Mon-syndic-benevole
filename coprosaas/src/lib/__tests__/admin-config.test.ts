import { describe, expect, it, vi } from 'vitest';
import { isAdminUser } from '../admin-config';

function clientReturning(result: { data: unknown; error: { message: string } | null }) {
  return {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve(result) }) }) }),
  };
}

describe('isAdminUser', () => {
  it('accepte un utilisateur présent dans admin_users', async () => {
    expect(await isAdminUser('u1', clientReturning({ data: { user_id: 'u1' }, error: null }))).toBe(true);
  });

  it('refuse un utilisateur absent', async () => {
    expect(await isAdminUser('u1', clientReturning({ data: null, error: null }))).toBe(false);
  });

  it('refuse l’accès (fail-closed) quand la lecture échoue', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await isAdminUser('u1', clientReturning({ data: { user_id: 'u1' }, error: { message: 'boom' } }))).toBe(false);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
