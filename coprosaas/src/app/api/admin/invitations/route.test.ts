import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ getRequestAdmin: vi.fn(), logAdminAction: vi.fn() }));
vi.mock('@/lib/admin-request', () => ({ getRequestAdmin: mocks.getRequestAdmin }));
vi.mock('@/lib/user-event-log', () => ({ logAdminAction: mocks.logAdminAction }));

import { DELETE } from './route';

function request(body: object) {
  return new Request('http://localhost/api/admin/invitations', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as NextRequest;
}

describe('DELETE /api/admin/invitations', () => {
  const eq = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    eq.mockResolvedValue({ error: null });
    mocks.getRequestAdmin.mockResolvedValue({
      user: { id: 'admin', email: 'admin@example.fr' },
      admin: { from: () => ({ delete: () => ({ eq }) }) },
    });
  });

  it('refuse les non-administrateurs', async () => {
    mocks.getRequestAdmin.mockResolvedValue(null);
    const response = await DELETE(request({ invitationId: 'inv-1' }));

    expect(response.status).toBe(403);
    expect(eq).not.toHaveBeenCalled();
  });

  it('refuse une suppression sans identifiant', async () => {
    const response = await DELETE(request({}));

    expect(response.status).toBe(400);
    expect(eq).not.toHaveBeenCalled();
  });

  it('ne journalise pas une suppression qui a échoué', async () => {
    eq.mockResolvedValue({ error: { message: 'base indisponible' } });
    const response = await DELETE(request({ invitationId: 'inv-1' }));

    expect(response.status).toBe(500);
    expect(mocks.logAdminAction).not.toHaveBeenCalled();
  });
});
