import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const createAdminClientMock = vi.fn();
const createClientMock = vi.fn();
const rateLimitMock = vi.fn();
const getClientIpMock = vi.fn();
const trackResendSendResultMock = vi.fn();
const resendSendMock = vi.fn();

vi.mock('resend', () => ({
  Resend: class {
    emails = { send: resendSendMock };
  },
}));

vi.mock('@/lib/rate-limit', () => ({
  rateLimit: rateLimitMock,
  getClientIp: getClientIpMock,
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: createAdminClientMock,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: createClientMock,
}));

vi.mock('@/lib/email-delivery', () => ({
  trackResendSendResult: trackResendSendResultMock,
}));

describe('POST /api/contact', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rateLimitMock.mockResolvedValue(true);
    getClientIpMock.mockReturnValue('127.0.0.1');
    resendSendMock.mockResolvedValue({ error: { message: 'provider down' } });
    trackResendSendResultMock.mockResolvedValue({ ok: false, errorMessage: 'provider down' });
    createClientMock.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
    });
  });

  const COPRO_ID = '123e4567-e89b-12d3-a456-426614174000';
  const OTHER_COPRO_ID = '223e4567-e89b-12d3-a456-426614174000';

  function signIn(id = 'user-1') {
    createClientMock.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id, email: 'Alice@Example.com' } } }) },
    });
  }

  function mockDatabase({ syndicOf = [] as string[], memberOf = [] as string[] } = {}) {
    const insertTicket = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: { id: 'ticket_1' } }) }),
    });
    const insertMessage = vi.fn().mockResolvedValue({ error: null });
    const rows = (data: unknown[]) => ({ select: () => ({ eq: vi.fn().mockResolvedValue({ data }) }) });

    createAdminClientMock.mockReturnValue({
      from: vi.fn().mockImplementation((table: string) => {
        if (table === 'coproprietes') return rows(syndicOf.map((id) => ({ id })));
        if (table === 'coproprietaires') return rows(memberOf.map((copropriete_id) => ({ copropriete_id })));
        if (table === 'support_tickets') return { insert: insertTicket };
        if (table === 'support_messages') return { insert: insertMessage };
        return { insert: vi.fn().mockResolvedValue({ error: null }) };
      }),
    });
    return { insertTicket, insertMessage };
  }

  async function send(body: Record<string, unknown>) {
    const { POST } = await import('./route');
    return POST(
      new Request('http://localhost/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Alice Martin', subject: 'Besoin d’aide', message: 'Je ne retrouve pas mes documents.', ...body }),
      }) as unknown as NextRequest,
    );
  }

  it('refuse un visiteur non connecté sans rien envoyer', async () => {
    const res = await send({ email: 'tiers@example.com' });

    expect(res.status).toBe(401);
    expect(resendSendMock).not.toHaveBeenCalled();
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });

  it('cree le ticket avec l’adresse du compte et son contexte, meme si l’email Resend echoue', async () => {
    signIn();
    const { insertTicket, insertMessage } = mockDatabase({ syndicOf: [COPRO_ID] });

    const res = await send({ email: 'tiers@example.com', coproprieteId: COPRO_ID, supportTopic: 'Question technique' });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.ticketId).toBe('ticket_1');
    expect(insertTicket).toHaveBeenCalledWith(expect.objectContaining({
      user_id: 'user-1',
      user_email: 'alice@example.com',
      requester_role: 'syndic',
      topic: 'Question technique',
      copropriete_id: COPRO_ID,
    }));
    expect(insertMessage).toHaveBeenCalled();
  });

  it('ne traite pas comme copropriétaire un syndic de plusieurs copropriétés', async () => {
    signIn();
    const { insertTicket } = mockDatabase({ syndicOf: [COPRO_ID, OTHER_COPRO_ID], memberOf: [COPRO_ID] });

    const res = await send({ supportRole: 'syndic', supportTopic: 'Question juridique' });

    expect(res.status).toBe(200);
    expect(insertTicket).toHaveBeenCalledWith(expect.objectContaining({ requester_role: 'syndic', copropriete_id: null }));
  });

  it('refuse un ticket coproprietaire hors support technique', async () => {
    signIn('user-copro');
    const { insertTicket } = mockDatabase({ memberOf: [COPRO_ID] });

    const res = await send({
      subject: 'Question sur mon solde',
      message: 'Pourquoi mon appel de fonds est-il aussi élevé ?',
      coproprieteId: COPRO_ID,
      supportRole: 'copropriétaire',
      supportTopic: 'Question sur mon solde',
    });
    const json = await res.json();

    expect(res.status).toBe(422);
    expect(json.message).toMatch(/support copropriétaire traite uniquement les problèmes techniques/i);
    expect(insertTicket).not.toHaveBeenCalled();
  });
});
