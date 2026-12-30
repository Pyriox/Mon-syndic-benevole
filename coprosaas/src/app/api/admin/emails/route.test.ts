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
const { syncRecentEmailDeliveries } = vi.hoisted(() => ({ syncRecentEmailDeliveries: vi.fn() }));
vi.mock('@/lib/email-sync', () => ({ syncRecentEmailDeliveries }));
const { suppressEmail, releaseEmail } = vi.hoisted(() => ({ suppressEmail: vi.fn(), releaseEmail: vi.fn() }));
vi.mock('@/lib/email-suppression', () => ({
  suppressEmail,
  releaseEmail,
  normalizeSuppressionEmail: (value: string | null | undefined) => (value ?? '').trim().toLowerCase(),
}));

import { POST } from './route';

const DELIVERY_ID = '123e4567-e89b-12d3-a456-426614174000';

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
    delivery = { id: DELIVERY_ID, status: 'failed', recipient_email: 'a@example.fr', template_key: 'appel_avis' };
    updatedRows = [{ id: DELIVERY_ID }];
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
    const response = await POST(request({ action: 'retry', deliveryId: DELIVERY_ID }));
    expect(response.status).toBe(200);
    const payload = update.mock.calls[0][0] as Record<string, unknown>;
    expect(payload).toMatchObject({ retry_count: 0 });
    expect(payload).not.toHaveProperty('status');
    expect(typeof payload.next_retry_at).toBe('string');
  });

  it('refuse les templates que les crons ne relancent pas', async () => {
    delivery = { id: DELIVERY_ID, status: 'failed', recipient_email: 'a@example.fr', template_key: 'welcome' };
    expect((await POST(request({ action: 'retry', deliveryId: DELIVERY_ID }))).status).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });

  it('signale un statut modifié entre-temps', async () => {
    updatedRows = [];
    expect((await POST(request({ action: 'retry', deliveryId: DELIVERY_ID }))).status).toBe(409);
  });

  it('signale un échec de synchronisation Resend au lieu d’annoncer un succès', async () => {
    syncRecentEmailDeliveries.mockResolvedValue({ imported: 0, updated: 0, failed: 0, errors: ['resend.emails.list : 429'] });
    const response = await POST(request({ action: 'sync' }));
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: 'resend.emails.list : 429' });
  });

  it('en groupe, ne replanifie que les envois en échec et relançables', async () => {
    const ids = [DELIVERY_ID, '223e4567-e89b-12d3-a456-426614174000', '323e4567-e89b-12d3-a456-426614174000'];
    const inIds = vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ select: vi.fn().mockResolvedValue({ data: [{ id: ids[0] }], error: null }) }) });
    const updateMany = vi.fn().mockReturnValue({ in: inIds });
    createAdminClient.mockReturnValue({
      from: () => ({
        select: () => ({ in: vi.fn().mockResolvedValue({ data: [
          { id: ids[0], status: 'failed', template_key: 'appel_avis' },
          { id: ids[1], status: 'delivered', template_key: 'appel_avis' },
          { id: ids[2], status: 'failed', template_key: 'welcome' },
        ], error: null }) }),
        update: updateMany,
      }),
    });

    const response = await POST(request({ action: 'retry_many', deliveryIds: ids }));

    expect(await response.json()).toMatchObject({ retried: 1, skipped: 2 });
    expect(inIds).toHaveBeenCalledWith('id', [ids[0]]);
  });

  it('marque des incidents comme traités sans relance, en ignorant les autres statuts', async () => {
    const ids = [DELIVERY_ID, '223e4567-e89b-12d3-a456-426614174000'];
    const select = vi.fn().mockResolvedValue({ data: [{ id: ids[0] }], error: null });
    const isNull = vi.fn().mockReturnValue({ select });
    const inStatuses = vi.fn().mockReturnValue({ is: isNull });
    const inIds = vi.fn().mockReturnValue({ in: inStatuses });
    const updateAck = vi.fn().mockReturnValue({ in: inIds });
    createAdminClient.mockReturnValue({ from: () => ({ update: updateAck }) });

    const response = await POST(request({ action: 'acknowledge_many', deliveryIds: ids }));

    expect(await response.json()).toMatchObject({ acknowledged: 1, skipped: 1 });
    expect(updateAck).toHaveBeenCalledWith({ acknowledged_at: expect.any(String), next_retry_at: null });
    expect(inStatuses).toHaveBeenCalledWith('status', ['failed', 'bounced', 'complained']);
    expect(isNull).toHaveBeenCalledWith('acknowledged_at', null);
  });

  it('bloque et débloque une adresse en la normalisant, et refuse une adresse invalide', async () => {
    expect((await POST(request({ action: 'suppress', email: '  Copro@Example.FR ' }))).status).toBe(200);
    expect(suppressEmail).toHaveBeenCalledWith(expect.objectContaining({ email: 'copro@example.fr', source: 'admin' }));

    expect((await POST(request({ action: 'release', email: 'copro@example.fr' }))).status).toBe(200);
    expect(releaseEmail).toHaveBeenCalledWith('copro@example.fr');

    expect((await POST(request({ action: 'suppress', email: 'pas-une-adresse' }))).status).toBe(400);
  });

  it('refuse un corps invalide ou un deliveryId mal formé', async () => {
    const invalidJson = new Request('http://localhost/api/admin/emails', { method: 'POST', body: '{oops' }) as NextRequest;
    expect((await POST(invalidJson)).status).toBe(400);
    expect((await POST(request({ action: 'retry', deliveryId: 'd1' }))).status).toBe(400);
  });
});
