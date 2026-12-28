import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  isAdminUser: vi.fn(),
  logAdminAction: vi.fn(),
  findAdminAuthUserByEmail: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock('@/lib/admin-config', () => ({ isAdminUser: mocks.isAdminUser }));
vi.mock('@/lib/user-event-log', () => ({ logAdminAction: mocks.logAdminAction }));
vi.mock('@/lib/admin-auth-users', () => ({ findAdminAuthUserByEmail: mocks.findAdminAuthUserByEmail }));

import { PATCH, POST } from './route';

const COPRO = '123e4567-e89b-12d3-a456-426614174000';
const OLD_SYNDIC = '223e4567-e89b-12d3-a456-426614174000';
const NEW_SYNDIC = '323e4567-e89b-12d3-a456-426614174000';

function request(body: object, method: string) {
  return new Request('http://localhost/api/admin/coproprietes', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as NextRequest;
}

describe('/api/admin/coproprietes', () => {
  const update = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'admin', email: 'admin@example.fr' } } }) },
    });
    mocks.isAdminUser.mockResolvedValue(true);
    update.mockReturnValue({ eq: vi.fn().mockReturnValue({ select: vi.fn().mockResolvedValue({ data: [{ id: COPRO }], error: null }) }) });
    mocks.createAdminClient.mockReturnValue({
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { syndic_id: OLD_SYNDIC, nom: 'Ancien nom' }, error: null }) }) }),
        update,
      }),
    });
  });

  it('journalise l’ancien et le nouveau syndic, rattachés à la copropriété et au compte visé', async () => {
    mocks.findAdminAuthUserByEmail.mockResolvedValue({ id: NEW_SYNDIC });
    const response = await POST(request({ action: 'reassign_syndic', coproId: COPRO, newEmail: 'Nouveau@Example.fr' }, 'POST'));

    expect(response.status).toBe(200);
    expect(mocks.logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      eventType: 'admin_syndic_reassigned',
      coproprieteId: COPRO,
      metadata: expect.objectContaining({
        targetUserId: NEW_SYNDIC,
        before: { syndic_id: OLD_SYNDIC },
        after: { syndic_id: NEW_SYNDIC },
      }),
    }));
  });

  it('journalise les valeurs avant et après une modification', async () => {
    update.mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) });
    const response = await PATCH(request({ coproId: COPRO, nom: 'Nouveau nom' }, 'PATCH'));

    expect(response.status).toBe(200);
    expect(mocks.logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      eventType: 'admin_copro_updated',
      coproprieteId: COPRO,
      metadata: expect.objectContaining({ before: { nom: 'Ancien nom' }, after: { nom: 'Nouveau nom' } }),
    }));
  });

  it('refuse les non-administrateurs', async () => {
    mocks.isAdminUser.mockResolvedValue(false);
    const response = await PATCH(request({ coproId: COPRO, nom: 'X' }, 'PATCH'));
    expect(response.status).toBe(403);
    expect(mocks.logAdminAction).not.toHaveBeenCalled();
  });
});
