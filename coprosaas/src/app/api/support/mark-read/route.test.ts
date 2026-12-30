import { describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const { createAdminClient, getSupportSession } = vi.hoisted(() => ({ createAdminClient: vi.fn(), getSupportSession: vi.fn() }));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } }),
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient }));
vi.mock('@/lib/support-session', () => ({ getSupportSession }));

import { POST } from './route';

describe('POST /api/support/mark-read', () => {
  it('ne marque rien comme lu pendant une session de support', async () => {
    getSupportSession.mockResolvedValue({ sessionId: 's', adminId: 'a', adminEmail: 'admin@example.fr' });

    const response = await POST(new Request('http://localhost/api/support/mark-read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticketIds: ['ticket-1'] }),
    }) as NextRequest);

    expect(response.status).toBe(200);
    expect(createAdminClient).not.toHaveBeenCalled();
  });
});
