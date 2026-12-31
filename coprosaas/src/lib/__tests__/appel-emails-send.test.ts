import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const send = vi.fn<(message: { to: string }) => Promise<{ data: { id: string }; error: null }>>(async () => ({ data: { id: 'm1' }, error: null }));
vi.mock('resend', () => ({ Resend: class { emails = { send }; } }));
vi.mock('@/lib/email-delivery', () => ({ trackEmailDelivery: vi.fn(async () => undefined) }));
vi.mock('@/lib/email-suppression', () => ({
  normalizeSuppressionEmail: (email: string) => email.toLowerCase(),
  getSuppressedEmails: async () => new Set(['bloque@exemple.fr']),
}));

const owner = (email: string) => ({ montant_du: 10, regularisation_ajustement: 0, coproprietaires: { nom: 'N', prenom: 'P', email, user_id: null } });

describe('sendAppelEmails', () => {
  it('écarte les adresses bloquées et les compte à part', async () => {
    const builder = {
      select: () => builder,
      eq: () => builder,
      gt: () => builder,
      then: (resolve: (value: unknown) => unknown) =>
        resolve({ data: [owner('ok@exemple.fr'), owner('Bloque@exemple.fr'), owner('')], error: null }),
    };
    const { sendAppelEmails } = await import('../appel-emails-send');

    const result = await sendAppelEmails({
      admin: { from: () => builder } as never,
      appel: { id: 'a', copropriete_id: 'c', titre: 'T', date_echeance: '2099-01-01' },
      coproprieteNom: 'Copro',
      type: 'avis',
      payload: {},
    });

    expect(send.mock.calls.map(([message]) => message.to)).toEqual(['ok@exemple.fr']);
    expect(result).toMatchObject({ sent: 1, failed: 0, unpaid: 3, suppressed: 1, withoutEmail: 1 });
  });
});
