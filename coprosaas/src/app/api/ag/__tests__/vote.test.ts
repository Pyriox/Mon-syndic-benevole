import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { buildVotingContext } from '@/lib/ag-votes';

const rpc = vi.fn();
const requireAgSyndic = vi.fn();

vi.mock('@/lib/user-event-log', () => ({ logEventForEmail: vi.fn() }));
vi.mock('@/lib/ag-server', () => ({
  requireAgSyndic,
  syndicCoproprietaireIds: vi.fn(async () => []),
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

  it('écarte le « pour » par correspondance quand la résolution est amendée (art. 17-1 A)', async () => {
    requireAgSyndic.mockResolvedValue({
      user: { id: 'u' },
      admin: { rpc },
      context: {
        ...context,
        resolutions: [{ id: 'res', majorite: 'article_24', type_resolution: 'budget_previsionnel', budget_postes: [{ libelle: 'Eau', montant: 100 }] }],
      },
    });
    const votes = { a: 'contre', b: 'pour' };

    await post({ votes, budgetPostes: [{ libelle: 'Eau', montant: 100, categorie: 'eau' }] });
    expect(rpc.mock.calls[0][1].p_votes).toHaveLength(2);

    await post({ votes, budgetPostes: [{ libelle: 'Eau', montant: 150, categorie: 'eau' }] });
    const { p_votes, p_champs } = rpc.mock.calls[1][1];
    expect(p_votes).toEqual([{ coproprietaire_id: 'a', vote: 'contre' }]);
    expect(p_champs.statut).toBe('refusee');
    expect(p_champs.budget_postes[0].categorie).toBe('eau');
    expect(p_champs.resultat.assimiles).toEqual([{ id: 'b', nom: 'B', voix: 100 }]);
    expect(p_champs.resultat.projet.budget_postes[0].montant).toBe(100);
  });
});

describe('POST feuille de présence après des votes', () => {
  it('exige une confirmation pour retirer un votant, puis annule le résultat', async () => {
    rpc.mockClear();
    rpc.mockResolvedValue({ error: null });
    requireAgSyndic.mockResolvedValue({
      user: { id: 'u' },
      admin: { rpc },
      context: {
        ...context,
        resolutions: [{ id: 'res', numero: 1, statut: 'approuvee', resultat: null }],
        votes: [{ resolution_id: 'res', coproprietaire_id: 'b', vote: 'pour' }],
      },
    });
    const { POST } = await import('../[agId]/presences/route');
    const send = async (extra: object) => (await POST(
      new Request('http://localhost', { method: 'POST', body: JSON.stringify({
        presences: [{ coproprietaire_id: 'a', statut: 'present' }, { coproprietaire_id: 'b', statut: 'absent' }],
        ...extra,
      }) }) as unknown as NextRequest,
      { params: Promise.resolve({ agId: 'ag' }) },
    ))!;

    const refus = await send({});
    expect(refus.status).toBe(409);
    expect((await refus.json()).confirmationRequise).toBe(true);
    expect(rpc).not.toHaveBeenCalled();

    expect((await send({ reinitialiserVotes: true })).status).toBe(200);
    expect(rpc.mock.calls.map((call) => call[0])).toEqual(['ag_enregistrer_presences', 'ag_enregistrer_vote']);
    expect(rpc.mock.calls[1][1]).toMatchObject({ p_votes: [], p_champs: { statut: 'en_attente' } });
  });
});
