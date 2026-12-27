import { describe, expect, it, vi } from 'vitest';
import { findAdminAuthUserByEmail, listAllAdminAuthUsers } from '../admin-auth-users';

describe('listAllAdminAuthUsers', () => {
  it('fetches all auth pages and returns metadata', async () => {
    const listUsers = vi
      .fn()
      .mockResolvedValueOnce({ data: { users: [{ id: '1' }, { id: '2' }], total: 5 }, error: null })
      .mockResolvedValueOnce({ data: { users: [{ id: '3' }, { id: '4' }], total: 5 }, error: null })
      .mockResolvedValueOnce({ data: { users: [{ id: '5' }], total: 5 }, error: null });

    const result = await listAllAdminAuthUsers({ auth: { admin: { listUsers } } } as never, 2);

    expect(result.users).toHaveLength(5);
    expect(result.total).toBe(5);
    expect(result.truncated).toBe(false);
  });

  it('flags the result as truncated only when an explicit max pages cap is reached', async () => {
    const listUsers = vi
      .fn()
      .mockResolvedValue({ data: { users: [{ id: '1' }, { id: '2' }], total: 99 }, error: null });

    const result = await listAllAdminAuthUsers({ auth: { admin: { listUsers } } } as never, 2, 2);

    expect(result.users).toHaveLength(4);
    expect(result.total).toBe(99);
    expect(result.truncated).toBe(true);
  });

  it('finds a user by email across multiple auth pages', async () => {
    const listUsers = vi
      .fn()
      .mockResolvedValueOnce({ data: { users: [{ id: '1', email: 'a@test.fr' }, { id: '2', email: 'b@test.fr' }], total: 3 }, error: null })
      .mockResolvedValueOnce({ data: { users: [{ id: '3', email: 'c@test.fr' }], total: 3 }, error: null });

    const user = await findAdminAuthUserByEmail({ auth: { admin: { listUsers } } } as never, 'c@test.fr', 2);

    expect(user?.id).toBe('3');
    expect(listUsers).toHaveBeenCalledTimes(2);
  });

  it('uses the indexed RPC lookup before scanning auth pages', async () => {
    const listUsers = vi.fn();
    const rpc = vi.fn().mockResolvedValue({ data: 'u-1', error: null });
    const getUserById = vi.fn().mockResolvedValue({ data: { user: { id: 'u-1', email: 'a@test.fr' } }, error: null });

    const user = await findAdminAuthUserByEmail({ rpc, auth: { admin: { listUsers, getUserById } } } as never, ' A@test.fr ');

    expect(user?.id).toBe('u-1');
    expect(rpc).toHaveBeenCalledWith('find_auth_user_id_by_email', { user_email: 'a@test.fr' });
    expect(listUsers).not.toHaveBeenCalled();
  });

  it('returns null when the RPC finds no account', async () => {
    const listUsers = vi.fn();
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });

    expect(await findAdminAuthUserByEmail({ rpc, auth: { admin: { listUsers } } } as never, 'x@test.fr')).toBeNull();
    expect(listUsers).not.toHaveBeenCalled();
  });

  it('falls back to the paginated scan when the RPC fails', async () => {
    const listUsers = vi.fn().mockResolvedValue({ data: { users: [{ id: '1', email: 'a@test.fr' }], total: 1 }, error: null });
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: 'boom' } });

    const user = await findAdminAuthUserByEmail({ rpc, auth: { admin: { listUsers } } } as never, 'a@test.fr');

    expect(user?.id).toBe('1');
    expect(listUsers).toHaveBeenCalledTimes(1);
  });
});
