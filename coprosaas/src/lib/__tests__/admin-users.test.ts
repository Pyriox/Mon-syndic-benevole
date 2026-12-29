import { describe, expect, it } from 'vitest';

import { excludeAdminsFromKpis, lastVisitAt, splitLinkedCopros } from '../admin-users';

describe('lastVisitAt', () => {
  it('ne prend ni l’inscription ni une valeur inventée quand le compte n’est jamais venu', () => {
    expect(lastVisitAt('2026-12-20', '2026-12-01')).toBe('2026-12-20');
    expect(lastVisitAt(null, '2026-12-01')).toBe('2026-12-01');
    expect(lastVisitAt(null, null)).toBeNull();
  });
});

describe('excludeAdminsFromKpis', () => {
  it('retire les admins de chaque compteur selon leur rôle, leur vérification et leur ancienneté', () => {
    const kpis = {
      total: 10, syndics: 7, members: 3, syndics_verified: 6, members_verified: 2, unconfirmed: 2,
      unconfirmed_old: 1, new_7d: 2, new_30d: 4, inactive_30d: 5, ticket_users: 1,
    };
    const result = excludeAdminsFromKpis(kpis, [
      { meta_role: null, email_confirmed_at: '2026-01-01', created_at: '2026-01-01T00:00:00Z' },
      { meta_role: 'copropriétaire', email_confirmed_at: null, created_at: '2026-12-27T00:00:00Z' },
    ], new Date('2026-12-29T00:00:00Z'));

    expect(result).toEqual({
      ...kpis, total: 8, syndics: 6, members: 2, syndics_verified: 5, members_verified: 2,
      unconfirmed: 1, new_7d: 1, new_30d: 3,
    });
  });
});

describe('splitLinkedCopros', () => {
  it('garde les deux rôles sans répéter la copropriété que le syndic habite', () => {
    const copro = (id: string) => ({ id });

    expect(splitLinkedCopros([copro('a')], [copro('a'), copro('b'), copro('b')]))
      .toEqual({ managed: [copro('a')], memberOnly: [copro('b')] });
  });
});
