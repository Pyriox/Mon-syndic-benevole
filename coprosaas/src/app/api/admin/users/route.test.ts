import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const { createClient, createAdminClient, isAdminUser } = vi.hoisted(() => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  isAdminUser: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient }));
vi.mock('@/lib/admin-config', () => ({ isAdminUser }));
vi.mock('@/lib/actions/log-user-event', () => ({ logAdminAction: vi.fn() }));

import { PATCH } from './route';

function request(body: object) {
  return new Request('http://localhost/api/admin/users', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as NextRequest;
}

describe('PATCH /api/admin/users', () => {
  const updateUserById = vi.fn();
  const upsertProfile = vi.fn();
  const updateFiches = vi.fn();
  const updateFichesEq = vi.fn();
  const selectFichesEq = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'admin', email: 'admin@example.fr' } } }) } });
    isAdminUser.mockResolvedValue(true);
    updateUserById.mockResolvedValue({ error: null });
    upsertProfile.mockResolvedValue({ error: null });
    updateFichesEq.mockResolvedValue({ error: null });
    updateFiches.mockReturnValue({ eq: updateFichesEq });
    selectFichesEq.mockResolvedValue({ data: [{ id: 'fiche-1' }, { id: 'fiche-2' }], error: null });
    createAdminClient.mockReturnValue({
      auth: { admin: {
        getUserById: vi.fn().mockResolvedValue({ data: { user: { user_metadata: { role: 'syndic' } } }, error: null }),
        updateUserById,
      } },
      from: (table: string) => {
        if (table === 'coproprietaires') return { select: vi.fn().mockReturnValue({ eq: selectFichesEq }), update: updateFiches };
        if (table === 'profiles') return { upsert: upsertProfile };
        throw new Error(`Unexpected table ${table}`);
      },
    });
  });

  it('refuse les utilisateurs non administrateurs', async () => {
    isAdminUser.mockResolvedValue(false);
    expect((await PATCH(request({ userId: 'target', nom: 'Martin' }))).status).toBe(403);
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('synchronise les champs modifiés sur les fiches liées et le profil', async () => {
    const response = await PATCH(request({ userId: 'target', prenom: ' Alice ', fullName: 'Alice Martin', telephone: '0102030405', adresse: ' 1 rue A ', solde: 999 }));
    expect(response.status).toBe(200);
    expect(updateUserById).toHaveBeenCalledWith('target', { user_metadata: { role: 'syndic', prenom: 'Alice', full_name: 'Alice Martin', phone: '0102030405', telephone: '0102030405' } });
    expect(upsertProfile).toHaveBeenCalledWith({ id: 'target', prenom: 'Alice', full_name: 'Alice Martin' }, { onConflict: 'id' });
    expect(updateFiches).toHaveBeenCalledWith({ prenom: 'Alice', telephone: '0102030405', adresse: '1 rue A' });
    expect(updateFichesEq).toHaveBeenCalledWith('user_id', 'target');
  });

  it('refuse les coordonnées sans fiche liée avant toute modification', async () => {
    selectFichesEq.mockResolvedValue({ data: [], error: null });
    expect((await PATCH(request({ userId: 'target', adresse: '1 rue A' }))).status).toBe(409);
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('signale un échec de synchronisation des fiches', async () => {
    updateFichesEq.mockResolvedValue({ error: { message: 'base indisponible' } });
    const response = await PATCH(request({ userId: 'target', telephone: '0102030405' }));
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('synchronisation des fiches impossible') });
  });
});
