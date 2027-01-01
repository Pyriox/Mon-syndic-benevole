import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { createClient, createAdminClient } = vi.hoisted(() => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ createClient }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient }));

import { GET } from './route';

const COPRO = '11111111-1111-4111-8111-111111111111';
const OTHER_COPRO = '22222222-2222-4222-8222-222222222222';
const INCIDENT = '33333333-3333-4333-8333-333333333333';

function request(coproId: string, path: string) {
  const params = new URLSearchParams({ coproId, path });
  return new NextRequest(`http://localhost/api/storage/download?${params}`);
}

describe('GET /api/storage/download', () => {
  const createSignedUrl = vi.fn();
  let incidentInCopro: boolean;
  let isSyndic: boolean;

  beforeEach(() => {
    vi.clearAllMocks();
    incidentInCopro = true;
    isSyndic = true;
    createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://storage.test/signed' }, error: null });
    createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'u1' } } }) } });
    createAdminClient.mockReturnValue({
      from: (table: string) => {
        const rows = table === 'documents'
          ? [{ url: `${COPRO}/avis-autre.pdf`, coproprietaire_id: 'cp-autre' }]
          : table === 'coproprietaires' ? [{ id: 'cp-moi' }] : [];
        const chain = {
          select: () => chain,
          eq: () => chain,
          not: () => chain,
          order: () => chain,
          range: () => chain,
          maybeSingle: () => Promise.resolve({
            data: table === 'incidents'
              ? (incidentInCopro ? { id: INCIDENT } : null)
              : (isSyndic ? { id: COPRO } : null),
          }),
          then: (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null }),
        };
        return chain;
      },
      storage: { from: () => ({ createSignedUrl }) },
    });
  });

  it('sert un fichier situé sous le préfixe de la copropriété', async () => {
    const response = await GET(request(COPRO, `${COPRO}/1-doc.pdf`));
    expect(response.status).toBe(307);
    expect(createSignedUrl).toHaveBeenCalledWith(`${COPRO}/1-doc.pdf`, 3600);
  });

  it.each([
    `${COPRO}/%2e%2e/${OTHER_COPRO}/1-doc.pdf`,
    `${COPRO}/../${OTHER_COPRO}/1-doc.pdf`,
    `${COPRO}/./1-doc.pdf`,
    `${COPRO}/.\t./${OTHER_COPRO}/1-doc.pdf`,
    `${COPRO}\\..\\${OTHER_COPRO}/1-doc.pdf`,
  ])('refuse le chemin détourné %s', async (path) => {
    const response = await GET(request(COPRO, path));
    expect(response.status).toBe(400);
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("refuse à un copropriétaire le document individuel d'un autre", async () => {
    isSyndic = false;
    expect((await GET(request(COPRO, `${COPRO}/avis-autre.pdf`))).status).toBe(403);
    expect((await GET(request(COPRO, `${COPRO}/commun.pdf`))).status).toBe(307);
  });

  it("refuse un fichier d'une autre copropriété", async () => {
    const response = await GET(request(COPRO, `${OTHER_COPRO}/1-doc.pdf`));
    expect(response.status).toBe(403);
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("sert la photo d'un incident de la copropriété", async () => {
    const response = await GET(request(COPRO, `incidents/${INCIDENT}-1700000000000.jpg`));
    expect(response.status).toBe(307);
  });

  it("refuse la photo d'un incident d'une autre copropriété", async () => {
    incidentInCopro = false;
    const response = await GET(request(COPRO, `incidents/${INCIDENT}-1700000000000.jpg`));
    expect(response.status).toBe(403);
    expect(createSignedUrl).not.toHaveBeenCalled();
  });
});
