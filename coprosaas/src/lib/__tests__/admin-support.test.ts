import { describe, expect, it, vi } from 'vitest';

import { loadAdminSupportView, parseSupportListParams } from '../admin-support';

const ME = '123e4567-e89b-12d3-a456-426614174000';
const OTHER = '223e4567-e89b-12d3-a456-426614174000';
const counts = { total: 13, pending: 1, ouvert: 1, en_cours: 2, resolu: 10 };

function params(values: Record<string, string> = {}) {
  return parseSupportListParams((key) => values[key]);
}

describe('parseSupportListParams', () => {
  it('écarte les valeurs inconnues ou mal formées', () => {
    expect(params({ status: 'x', assignee: 'x', page: '-3', ticket: '../x', q: '  abc ' }))
      .toEqual({ status: 'all', q: 'abc', assignee: 'all', page: 1, ticket: null });
  });

  it('conserve les filtres valides', () => {
    expect(params({ status: 'en_cours', assignee: 'me', page: '2', ticket: ME }))
      .toMatchObject({ status: 'en_cours', assignee: 'me', page: 2, ticket: ME });
    expect(params({ status: 'pending' }).status).toBe('pending');
  });
});

describe('loadAdminSupportView', () => {
  const ticket = (id: string) => ({ id, subject: id });

  it('revient à la dernière page et charge le ticket demandé hors page', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: { total: 13, rows: [], counts }, error: null })
      .mockResolvedValueOnce({ data: { total: 13, rows: [ticket(ME)], counts }, error: null })
      .mockResolvedValueOnce({ data: { total: 1, rows: [ticket(OTHER)], counts }, error: null });

    const view = await loadAdminSupportView({ rpc } as never, params({ page: '9', ticket: OTHER }), ME);

    expect(view.page).toBe(2);
    expect(rpc.mock.calls[1][1]).toMatchObject({ p_offset: 12, p_me: ME });
    expect(rpc.mock.calls[2][1]).toEqual({ p_ticket: OTHER, p_limit: 1 });
    expect(view.selected?.id).toBe(OTHER);
    expect(view.error).toBeNull();
  });

  it('remonte l’erreur au lieu d’une liste vide silencieuse', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: 'boom' } });

    const view = await loadAdminSupportView({ rpc } as never, params(), ME);

    expect(view.error).toBe('boom');
    expect(view.tickets).toEqual([]);
    spy.mockRestore();
  });
});
