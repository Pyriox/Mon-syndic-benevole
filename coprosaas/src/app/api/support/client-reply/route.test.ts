import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const { sendMock, ticketUpdate, ticket } = vi.hoisted(() => ({
  sendMock: vi.fn(),
  ticketUpdate: vi.fn(),
  ticket: { id: 'ticket-1', status: 'resolu', user_name: 'Alice', user_email: 'alice@example.com', subject: 'Question' },
}));

vi.mock('resend', () => ({ Resend: class { emails = { send: sendMock }; } }));
vi.mock('@/lib/rate-limit', () => ({ rateLimit: vi.fn().mockResolvedValue(true), getClientIp: () => '127.0.0.1' }));
vi.mock('@/lib/email-delivery', () => ({ trackResendSendResult: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => table === 'support_tickets'
      ? {
          select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: ticket, error: null }) }) }) }),
          update: ticketUpdate,
        }
      : { insert: async () => ({ error: null }) },
  }),
}));

import { POST } from './route';

const reply = () => POST(new Request('http://localhost/api/support/client-reply', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ ticketId: ticket.id, message: 'Le problème persiste.' }),
}) as NextRequest);

describe('POST /api/support/client-reply', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ticketUpdate.mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) });
  });

  it('rouvre un ticket résolu et attend l’envoi de la notification', async () => {
    let delivered = false;
    sendMock.mockImplementation(() => new Promise((resolve) => setTimeout(() => {
      delivered = true;
      resolve({ data: { id: 'mail-1' }, error: null });
    }, 10)));

    const response = await reply();

    expect(await response.json()).toMatchObject({ reopened: true });
    expect(ticketUpdate).toHaveBeenCalledWith({ status: 'ouvert' });
    expect(delivered).toBe(true);
  });
});
