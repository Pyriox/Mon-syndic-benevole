import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { buildVotingContext } from '@/lib/ag-votes';

const rpc = vi.fn();
const requireAgSyndic = vi.fn();

vi.mock('@/lib/ag-server', () => ({
  requireAgSyndic,
  syndicCoproprietaireId: vi.fn(),
  agRpcError: vi.fn(),
}));

const context = {
  ag: { statut: 'en_cours', copropriete_id: 'copro' },
  resolutions: [{ id: 'res', majorite: 'article_25', type_resolution: null }],
  membres: ['a', 'b', 'c'].map((id) => ({ id, nom: id.toUpperCase() })),
  presences: [
    { coproprietaire_id: 'a', statut: 'present' },
    { coproprietaire_id: 'b', statut: 'correspondance' },
    { coproprietaire_id: 'c', statut: 'absent' },
  ],
  voting: buildVotingContext(['a', 'b', 'c'].map((id) => ({ coproprietaire_id: id, tantiemes: 100 }))),
};

async function post(body: unknown) {
  const { POST } = await import('../[agId]/resolutions/[resolutionId]/vote/route');
  const request = new Request('http://localhost', { method: 'POST', body: JSON.stringify(body) }) as unknown as NextRequest;
  return (await POST(request, { params: Promise.resolve({ agId: 'ag', resolutionId: 'res' }) }))!;
}

describe('POST vote d’une résolution', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rpc.mockResolvedValue({ error: null });
    requireAgSyndic.mockResolvedValue({ user: { id: 'u' }, admin: { rpc }, context });
  });

  it('refuse le vote d’un absent', async () => {
    const res = await post({ votes: { a: 'pour', b: 'pour', c: 'pour' } });
    expect(res.status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('exige le second vote avant d’enregistrer, puis fige les deux tours', async () => {
    const votes = { a: 'pour', b: 'contre' };
    const premier = await post({ votes });
    expect(premier.status).toBe(409);
    expect((await premier.json()).secondVoteRequis).toBe('article_24');
    expect(rpc).not.toHaveBeenCalled();

    const second = await post({ votes, secondVotes: { a: 'pour', b: 'abstention' }, statut: 'refusee' });
    expect(second.status).toBe(200);
    const { p_champs } = rpc.mock.calls[0][1];
    expect(p_champs.statut).toBe('approuvee');
    expect(p_champs.resultat.tours).toHaveLength(2);
  });
});
