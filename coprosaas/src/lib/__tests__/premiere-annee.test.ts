import { beforeEach, describe, expect, it, vi } from 'vitest';

let tables: Record<string, Array<Record<string, unknown>>> = {};
let erreur: { message: string } | null = null;

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const requete = {
        select: () => requete,
        eq: () => requete,
        not: () => requete,
        order: () => requete,
        limit: async () => ({ data: tables[table] ?? [], error: erreur }),
      };
      return requete;
    },
  }),
}));

describe('premiereAnnee', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2027-06-01T12:00:00Z') });
    tables = {};
    erreur = null;
  });

  it('borne à la plus ancienne année contenant des données', async () => {
    tables = {
      depenses: [{ date_depense: '2026-01-04' }],
      assemblees_generales: [{ date_ag: '2026-03-08T11:00:00Z' }],
    };
    const { premiereAnnee } = await import('../earlier-year');
    expect(await premiereAnnee('copro')).toBe(2026);
  });

  it('reste sur l’année en cours sans aucune donnée', async () => {
    const { premiereAnnee } = await import('../earlier-year');
    expect(await premiereAnnee('copro')).toBe(2027);
  });

  it('ne masque pas l’historique si la lecture échoue', async () => {
    erreur = { message: 'panne' };
    const { premiereAnnee } = await import('../earlier-year');
    expect(await premiereAnnee('copro')).toBe(2000);
  });
});
