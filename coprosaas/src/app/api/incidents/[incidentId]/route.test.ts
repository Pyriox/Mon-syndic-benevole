import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { DELETE } from './route';

const mocks = vi.hoisted(() => ({ deleted: vi.fn(), removePhotos: vi.fn() }));

vi.mock('@/lib/supabase/server', () => {
  const query = { delete: () => query, eq: () => query, select: () => mocks.deleted() };
  return {
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u' } } }) }, from: () => query }),
  };
});
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }));
vi.mock('@/lib/incident-photos', () => ({ removeIncidentPhotos: mocks.removePhotos }));

const call = () => DELETE(
  new NextRequest('http://localhost/api/incidents/i', { method: 'DELETE' }),
  { params: Promise.resolve({ incidentId: 'i' }) },
);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.removePhotos.mockResolvedValue(undefined);
});

describe('DELETE /api/incidents/[incidentId]', () => {
  it('garde les photos quand les droits ne permettent pas de supprimer l’incident', async () => {
    mocks.deleted.mockResolvedValue({ data: [], error: null });

    expect((await call()).status).toBe(403);
    expect(mocks.removePhotos).not.toHaveBeenCalled();
  });

  it('retire les photos de l’incident supprimé', async () => {
    mocks.deleted.mockResolvedValue({ data: [{ id: 'i' }], error: null });

    expect((await call()).status).toBe(200);
    expect(mocks.removePhotos).toHaveBeenCalledWith(expect.anything(), 'i');
  });
});
