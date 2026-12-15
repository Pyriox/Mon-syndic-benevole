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
vi.mock('@/lib/user-event-log', () => ({ logAdminAction: vi.fn() }));

import { POST } from './route';

function request(body: object) {
  return new Request('http://localhost/api/admin/emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as NextRequest;
}

describe('POST /api/admin/emails (retry)', () => {
  const update = vi.fn();
  let delivery: { id: string; status: string; recipient_email: string; template_key: string } | null;
  let updatedRows: Array<{ id: string }>;

  beforeEach(() => {
    vi.clearAllMocks();
    delivery = { id: 'd1', status: 'failed', recipient_email: 'a@example.fr', template_key: 'appel_avis' };
    updatedRows = [{ id: 'd1' }];
    createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'admin', email: 'admin@example.fr' } } }) } });
    isAdminUser.mockResolvedValue(true);
    const chain = { eq: vi.fn(), select: vi.fn() };
    chain.eq.mockReturnValue(chain);
    chain.select.mockImplementation(() => Promise.resolve({ data: updatedRows, error: null }));
    update.mockReturnValue(chain);
    createAdminClient.mockReturnValue({
      from: () => ({
        select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ maybeSingle: vi.fn().mockImplementation(() => Promise.resolve({ data: delivery, error: null })) }) }),
        update,
      }),
    });
  });

  it('rend un échec éligible à la relance des crons sans changer son statut', async () => {
    const response = await POST(request({ action: 'retry', deliveryId: 'd1' }));
    expect(response.status).toBe(200);
    const payload = update.mock.calls[0][0] as Record<string, unknown>;
    expect(payload).toMatchObject({ retry_count: 0 });
    expect(payload).not.toHaveProperty('status');
    expect(typeof payload.next_retry_at).toBe('string');
  });

  it('refuse les templates que les crons ne relancent pas', async () => {
    delivery = { id: 'd1', status: 'failed', recipient_email: 'a@example.fr', template_key: 'welcome' };
    expect((await POST(request({ action: 'retry', deliveryId: 'd1' }))).status).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });

  it('signale un statut modifié entre-temps', async () => {
    updatedRows = [];
    expect((await POST(request({ action: 'retry', deliveryId: 'd1' }))).status).toBe(409);
  });
});
