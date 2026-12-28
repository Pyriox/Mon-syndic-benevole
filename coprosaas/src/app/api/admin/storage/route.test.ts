import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ getRequestAdmin: vi.fn(), logAdminAction: vi.fn() }));
vi.mock('@/lib/admin-request', () => ({ getRequestAdmin: mocks.getRequestAdmin }));
vi.mock('@/lib/user-event-log', () => ({ logAdminAction: mocks.logAdminAction }));

import { DELETE } from './route';

const COPRO = '123e4567-e89b-12d3-a456-426614174000';
const PATH = `${COPRO}/facture.pdf`;

function request(path: string) {
  const params = new URLSearchParams({ coproId: COPRO, path });
  return new NextRequest(`http://localhost/api/admin/storage?${params}`, { method: 'DELETE' });
}

describe('DELETE /api/admin/storage', () => {
  const remove = vi.fn();
  const deleteIn = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    remove.mockResolvedValue({ error: null });
    deleteIn.mockResolvedValue({ error: null });
    const rows = [
      { id: 'chemin', url: PATH },
      { id: 'ancienne-url', url: `https://x.supabase.co/storage/v1/object/public/documents/${PATH}` },
      { id: 'autre', url: `${COPRO}/autre.pdf` },
    ];
    mocks.getRequestAdmin.mockResolvedValue({
      user: { id: 'admin', email: 'admin@example.fr' },
      admin: {
        from: () => ({
          select: () => ({ eq: () => ({ order: () => ({ range: vi.fn().mockResolvedValue({ data: rows, error: null }) }) }) }),
          delete: () => ({ in: deleteIn }),
        }),
        storage: { from: () => ({ remove }) },
      },
    });
  });

  it('retire les fiches qui pointent vers le fichier, et elles seules', async () => {
    const response = await DELETE(request(PATH));

    expect(response.status).toBe(200);
    expect(deleteIn).toHaveBeenCalledWith('id', ['chemin', 'ancienne-url']);
    expect(remove).toHaveBeenCalledWith([PATH]);
  });

  it('conserve le fichier quand les fiches ne peuvent pas être supprimées', async () => {
    deleteIn.mockResolvedValue({ error: { message: 'base indisponible' } });
    const response = await DELETE(request(PATH));

    expect(response.status).toBe(500);
    expect(remove).not.toHaveBeenCalled();
  });

  it('refuse un chemin hors du dossier de la copropriété', async () => {
    const response = await DELETE(request(`${COPRO}/../autre/fichier.pdf`));

    expect(response.status).toBe(400);
    expect(remove).not.toHaveBeenCalled();
    expect(deleteIn).not.toHaveBeenCalled();
  });
});
