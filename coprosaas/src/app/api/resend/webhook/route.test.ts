import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const verifyMock = vi.fn();
const applyProviderEventMock = vi.fn();
const pushAdminAlertMock = vi.fn();
const suppressEmailMock = vi.fn();

vi.mock('resend', () => ({
  Resend: class {
    webhooks = { verify: verifyMock };
  },
}));

vi.mock('@/lib/email-delivery', () => ({
  applyProviderEvent: applyProviderEventMock,
}));

vi.mock('@/lib/email-suppression', () => ({
  suppressEmail: suppressEmailMock,
}));

vi.mock('@/lib/notification-center', () => ({
  pushAdminAlert: pushAdminAlertMock,
}));

function makeRequest(headers?: Record<string, string>, body = '{}'): Request {
  return new Request('http://localhost/api/resend/webhook', {
    method: 'POST',
    headers,
    body,
  });
}

const signedHeaders = {
  'content-type': 'application/json',
  'svix-id': 'msg_1',
  'svix-timestamp': '1711994400',
  'svix-signature': 'sig_1',
};

function bounceEvent(bounce: Record<string, unknown>) {
  return {
    type: 'email.bounced',
    created_at: '2026-04-01T18:00:00.000Z',
    data: { email_id: 'email_123', to: ['copro@example.com'], subject: 'Test', bounce },
  };
}

const bouncedDelivery = {
  id: 'delivery_1',
  recipient_email: 'copro@example.com',
  copropriete_id: 'copro_1',
  ag_id: null,
  template_key: 'appel_avis',
  status: 'sent',
};

describe('POST /api/resend/webhook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.RESEND_WEBHOOK_SECRET = 'whsec_test';
    process.env.RESEND_API_KEY = 're_test';
    applyProviderEventMock.mockResolvedValue({ delivery: null, newStatus: null, applied: false });
    pushAdminAlertMock.mockResolvedValue(undefined);
    suppressEmailMock.mockResolvedValue(undefined);
  });

  it('retourne 400 si les headers svix sont absents', async () => {
    const { POST } = await import('./route');
    const res = await POST(makeRequest({ 'content-type': 'application/json' }) as never);

    expect(res.status).toBe(400);
    expect(verifyMock).not.toHaveBeenCalled();
  });

  it('applique un evenement valide et alerte en cas de bounce', async () => {
    verifyMock.mockReturnValue(bounceEvent({ message: 'Mailbox unavailable' }));
    applyProviderEventMock.mockResolvedValue({ delivery: bouncedDelivery, newStatus: 'bounced', applied: true });

    const { POST } = await import('./route');
    const res = await POST(makeRequest(signedHeaders, '{"ok":true}') as never);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(applyProviderEventMock).toHaveBeenCalledWith(expect.objectContaining({
      providerMessageId: 'email_123',
      providerEvent: 'email.bounced',
      eventId: 'msg_1',
      payload: {
        email_id: 'email_123',
        to: ['copro@example.com'],
        subject: 'Test',
        bounce: { message: 'Mailbox unavailable' },
      },
      recipientEmail: 'copro@example.com',
      subject: 'Test',
    }));
    expect(pushAdminAlertMock).toHaveBeenCalledTimes(1);
    expect(pushAdminAlertMock).toHaveBeenCalledWith(expect.objectContaining({ href: '/admin/emails/delivery_1' }));
    expect(json).toEqual({ ok: true, matched: true, status: 'bounced' });
  });

  it('bloque l’adresse après un rebond définitif seulement', async () => {
    applyProviderEventMock.mockResolvedValue({ delivery: bouncedDelivery, newStatus: 'bounced', applied: true });
    const { POST } = await import('./route');

    verifyMock.mockReturnValue(bounceEvent({ message: 'Boîte pleine', type: 'Transient' }));
    await POST(makeRequest(signedHeaders) as never);
    expect(suppressEmailMock).not.toHaveBeenCalled();

    verifyMock.mockReturnValue(bounceEvent({ message: 'Adresse inconnue', type: 'Permanent' }));
    await POST(makeRequest(signedHeaders) as never);
    expect(suppressEmailMock).toHaveBeenCalledWith(expect.objectContaining({ email: 'copro@example.com', source: 'webhook' }));
  });

  it('n’alerte ni ne bloque sur un rejeu déjà traité', async () => {
    verifyMock.mockReturnValue(bounceEvent({ message: 'Adresse inconnue', type: 'Permanent' }));
    applyProviderEventMock.mockResolvedValue({ delivery: bouncedDelivery, newStatus: 'bounced', applied: false });

    const { POST } = await import('./route');
    const res = await POST(makeRequest(signedHeaders) as never);

    expect(res.status).toBe(200);
    expect(pushAdminAlertMock).not.toHaveBeenCalled();
    expect(suppressEmailMock).not.toHaveBeenCalled();
  });
});