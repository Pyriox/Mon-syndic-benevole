import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, PATCH, POST } from './route';

const mocks = vi.hoisted(() => ({
  sessionUser: vi.fn(),
  send: vi.fn(),
  track: vi.fn(),
  tables: {} as Record<string, Record<string, unknown>[]>,
}));

vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [] }) }));
vi.mock('resend', () => ({ Resend: class { emails = { send: mocks.send }; } }));
vi.mock('@/lib/rate-limit', () => ({ rateLimit: async () => true, getClientIp: () => 'ip' }));
vi.mock('@/lib/email-delivery', () => ({ trackResendSendResult: mocks.track }));

// Base en mémoire : les filtres eq/neq/is/ilike s'appliquent réellement.
function db() {
  return {
    from: (table: string) => {
      const filters: ((row: Record<string, unknown>) => boolean)[] = [];
      let patch: Record<string, unknown> | null = null;
      let inserted: Record<string, unknown> | null = null;
      const run = () => {
        const rows = (mocks.tables[table] ??= []);
        if (inserted) {
          rows.push(inserted);
          return [inserted];
        }
        const found = rows.filter((row) => filters.every((filter) => filter(row)));
        if (patch) found.forEach((row) => Object.assign(row, patch));
        return found;
      };
      const query = {
        select: () => query,
        eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return query; },
        neq: (k: string, v: unknown) => { filters.push((r) => r[k] !== v); return query; },
        is: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return query; },
        ilike: (k: string, v: string) => { filters.push((r) => String(r[k]).toLowerCase() === v.toLowerCase()); return query; },
        update: (values: Record<string, unknown>) => { patch = values; return query; },
        insert: (values: Record<string, unknown>) => { inserted = { token: 'secret-token', statut: 'en_attente', ...values }; return query; },
        single: async () => ({ data: run()[0] ?? null, error: null }),
        maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve({ data: run(), error: null })),
      };
      return query;
    },
  };
}
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db() }));
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ ...db(), auth: { getUser: async () => ({ data: { user: mocks.sessionUser() } }) } }),
}));

const request = (method: string, body: unknown) =>
  new NextRequest('http://localhost/api/invitations', { method, body: JSON.stringify(body) });

const pending = (statut: string) => ({
  token: 't', email: 'marie@example.fr', copropriete_id: 'c', statut, expires_at: '2999-01-01T00:00:00Z',
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sessionUser.mockReturnValue({ id: 'syndic', email: 'syndic@example.fr' });
  mocks.send.mockResolvedValue({ data: { id: 'm' }, error: null });
  mocks.track.mockResolvedValue({ ok: true, errorMessage: null });
  mocks.tables = {
    coproprietes: [{ id: 'c', nom: 'Les Lilas', syndic_id: 'syndic' }],
    coproprietaires: [{ id: 'f', copropriete_id: 'c', email: 'marie@example.fr', user_id: null, lot_id: null }],
    invitations: [],
  };
});

describe('/api/invitations', () => {
  it('ne communique jamais le lien ni le jeton au syndic, même si l’e-mail échoue', async () => {
    for (const ok of [true, false]) {
      mocks.track.mockResolvedValueOnce({ ok, errorMessage: ok ? null : 'refus' });
      const body = await (await POST(request('POST', { coproprietaire_id: 'f' }))).json();
      expect(body.emailSent).toBe(ok);
      expect(JSON.stringify(body)).not.toMatch(/secret-token|register/);
    }
    // Le suivi des e-mails est lisible par le syndic
    expect(JSON.stringify(mocks.track.mock.calls.map((call) => call[1]))).not.toContain('secret-token');
  });

  it('refuse une invitation annulée, ou dont la fiche a changé d’adresse', async () => {
    const get = () => GET(new NextRequest('http://localhost/api/invitations?token=t'));

    mocks.tables.invitations = [pending('annulee')];
    expect((await get()).status).toBe(410);

    mocks.tables.invitations = [pending('en_attente')];
    mocks.tables.coproprietaires[0].email = 'nouvelle@example.fr';
    expect((await get()).status).toBe(410);
  });

  it('rattache uniquement le compte de la session, à toutes les fiches de son adresse', async () => {
    mocks.tables.invitations = [pending('en_attente')];
    mocks.tables.coproprietaires.push({ id: 'sci', copropriete_id: 'c', email: 'marie@example.fr', user_id: null });

    mocks.sessionUser.mockReturnValue({ id: 'intrus', email: 'autre@example.fr' });
    expect((await PATCH(request('PATCH', { token: 't', user_id: 'intrus' }))).status).toBe(403);

    mocks.sessionUser.mockReturnValue({ id: 'marie', email: 'marie@example.fr' });
    expect((await PATCH(request('PATCH', { token: 't' }))).status).toBe(200);
    expect(mocks.tables.coproprietaires.map((row) => row.user_id)).toEqual(['marie', 'marie']);
  });
});
