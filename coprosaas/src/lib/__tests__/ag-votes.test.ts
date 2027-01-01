import { describe, expect, it } from 'vitest';
import { buildVotingContext, decider, decompter, joursFrancsAvantAg, verifierPouvoirs, type VoteValue } from '../ag-votes';

const lots = (tantiemes: number[]) => tantiemes.map((t, i) => ({ coproprietaire_id: `c${i + 1}`, tantiemes: t }));
const votes = (values: string): Record<string, VoteValue> => Object.fromEntries(
  [...values].map((v, i) => [`c${i + 1}`, v === 'p' ? 'pour' : v === 'c' ? 'contre' : 'abstention']),
);
const statut = (decision: ReturnType<typeof decider>) => ('statut' in decision ? decision.statut : decision.secondVoteRequis);

describe('majorités d’assemblée générale', () => {
  const context = buildVotingContext(lots([100, 100, 100, 100, 100, 100]));

  it('article 24 : les abstentions ne comptent pas', () => {
    expect(statut(decider('article_24', votes('ppcaaa'), null, context))).toBe('approuvee');
  });

  it('article 25 : le tiers des voix ouvre un second vote obligatoire à l’article 24', () => {
    expect(statut(decider('article_25', votes('ppcccc'), null, context))).toBe('article_24');
    expect(statut(decider('article_25', votes('ppcccc'), votes('ppcaaa'), context))).toBe('approuvee');
  });

  it('article 25 : sous le tiers, rejet sans second vote possible', () => {
    expect(statut(decider('article_25', votes('pccccc'), votes('pppppp'), context))).toBe('refusee');
  });

  it('article 26 : compte tous les membres, pas seulement les votants', () => {
    // 3 membres sur 6 : pas la majorité des membres, même avec 100 % des votants favorables.
    // Le tiers des voix est atteint : second vote à l'article 25 (26-1), ici encore insuffisant.
    const trois: Record<string, VoteValue> = { c1: 'pour', c2: 'pour', c3: 'pour' };
    expect(statut(decider('article_26', trois, null, context))).toBe('article_25');
    expect(statut(decider('article_26', trois, trois, context))).toBe('refusee');
    expect(statut(decider('article_26', votes('ppppcc'), null, context))).toBe('approuvee');
  });

  it('article 26 : un participant sans lot ne compte pas parmi les membres', () => {
    const avecSansLot = { ...votes('pppccc'), sans_lot: 'pour' as VoteValue };
    expect(decompter(avecSansLot, context)).toMatchObject({ pour: 300, nbPour: 3, nbContre: 3 });
    expect(statut(decider('article_26', avecSansLot, avecSansLot, context))).toBe('refusee');
  });

  it('unanimité : une abstention ou un absent suffit à rejeter', () => {
    expect(statut(decider('unanimite', votes('pppppp'), null, context))).toBe('approuvee');
    expect(statut(decider('unanimite', votes('pppppa'), null, context))).toBe('refusee');
    expect(statut(decider('unanimite', votes('ppppp'), null, context))).toBe('refusee');
  });

  it('délai de convocation : jours francs, sans le jour de notification ni celui de l’AG', () => {
    expect(joursFrancsAvantAg('2027-02-23', '2027-02-01')).toBe(21);
    expect(joursFrancsAvantAg('2027-02-22', '2027-02-01')).toBe(20);
  });

  it('article 22 : réduit les voix du copropriétaire majoritaire', () => {
    const majoritaire = buildVotingContext(lots([600, 200, 200]));
    expect(majoritaire.voix.c1).toBe(400);
    expect(majoritaire.totalVoix).toBe(800);
    expect(statut(decider('article_24', votes('pcc'), null, majoritaire))).toBe('refusee');
  });

  it('pouvoirs : au-delà de trois mandats, le mandataire ne dépasse pas 10 % des voix', () => {
    const grand = buildVotingContext(lots(Array(10).fill(100)));
    const presences = [
      { coproprietaire_id: 'c1', statut: 'present' },
      ...['c2', 'c3', 'c4', 'c5'].map((id) => ({ coproprietaire_id: id, statut: 'represente', represente_par_id: 'c1' })),
    ];
    expect(verifierPouvoirs(presences, grand, [])).toContain('10');
    expect(verifierPouvoirs(presences.slice(0, 4), grand, [])).toBeNull();
    expect(verifierPouvoirs(presences.slice(0, 2), grand, ['c9', 'c1'])).toMatch(/syndic/i);
  });
});
