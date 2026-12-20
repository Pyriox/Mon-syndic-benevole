// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Vérifie que le client paresseux rejoue correctement les chaînes sur le vrai supabase-js
// (builders PostgREST, rpc, auth) sans toucher au réseau : fetch est simulé.
const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
  void _init;
  const url = String(input);
  const body = url.includes('/rpc/') ? { ok: true } : [{ id: 'row-1' }];
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
});

type LazyClient = typeof import('./lazy-client').createClient;
let createClient: LazyClient;

function lastRequest() {
  const [input, init] = fetchMock.mock.calls.at(-1) ?? [];
  return { url: decodeURIComponent(String(input)), init: (init ?? {}) as RequestInit };
}

beforeAll(async () => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubGlobal('fetch', fetchMock);
  ({ createClient } = await import('./lazy-client'));
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('lazy supabase client sur le vrai supabase-js', () => {
  it('exécute un select filtré', async () => {
    const { data, error } = await createClient().from('lots').select('id').eq('copropriete_id', 'c1');

    expect(error).toBeNull();
    expect(data).toEqual([{ id: 'row-1' }]);
    expect(lastRequest().url).toContain('/rest/v1/lots?select=id&copropriete_id=eq.c1');
  });

  it('permet de dériver une requête conditionnelle depuis une base commune', async () => {
    const base = createClient().from('document_dossiers').select('id').eq('nom', 'AG');
    const withParent = base.eq('parent_id', 'p1');
    const withoutParent = base.is('parent_id', null);

    await withParent.maybeSingle();
    expect(lastRequest().url).toContain('nom=eq.AG');
    expect(lastRequest().url).toContain('parent_id=eq.p1');

    await withoutParent.maybeSingle();
    expect(lastRequest().url).toContain('parent_id=is.null');
  });

  it('envoie un insert avec retour de la ligne créée', async () => {
    await createClient().from('document_dossiers').insert({ nom: 'AG' }).select('id').single();

    const { url, init } = lastRequest();
    expect(url).toContain('/rest/v1/document_dossiers');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ nom: 'AG' });
  });

  it('appelle une fonction rpc, y compris renvoyée par une fonction async', async () => {
    const callRpc = async (client: ReturnType<LazyClient>) => client.rpc('apply_coproprietaire_balance_delta', { p_delta: 10 });

    const { error } = await callRpc(createClient());

    expect(error).toBeNull();
    const { url, init } = lastRequest();
    expect(url).toContain('/rest/v1/rpc/apply_coproprietaire_balance_delta');
    expect(JSON.parse(String(init.body))).toEqual({ p_delta: 10 });
  });

  it('exécute plusieurs mises à jour dans un Promise.all', async () => {
    fetchMock.mockClear();

    await Promise.all(
      ['a', 'b', 'c'].map((id, index) => createClient().from('lots').update({ position: index + 1 }).eq('id', id)),
    );

    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('expose auth.getUser sans session', async () => {
    const { data } = await createClient().auth.getUser();

    expect(data.user).toBeNull();
  });
});
