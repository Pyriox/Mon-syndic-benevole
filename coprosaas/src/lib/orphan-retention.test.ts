import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const mocks = vi.hoisted(() => ({ batch: vi.fn(), track: vi.fn(), deleteData: vi.fn() }));
vi.mock('resend', () => ({ Resend: class { batch = { send: mocks.batch }; } }));
vi.mock('@/lib/email-delivery', () => ({ trackEmailDelivery: mocks.track }));
vi.mock('@/lib/delete-copropriete-data', () => ({ deleteCoproprieteData: mocks.deleteData }));

import { orphanDeletionDate, processOrphanedCopros } from './orphan-retention';

const now = new Date('2027-04-01T00:00:00Z');
const copro = { id: 'c1', nom: 'Les Lilas', orphan_notified_at: '2027-01-01T00:00:00Z' };

type Step = 'notify' | 'remind' | 'delete';

/** Client factice : `due` indique l'étape pour laquelle la copropriété est sélectionnée. */
function makeAdmin(due: Step, currentSyndic: string | null = null) {
  const updates: Array<Record<string, unknown>> = [];
  const filters: string[] = [];
  const from = (table: string) => {
    const ops: Array<[string, unknown[]]> = [];
    const builder: unknown = new Proxy({}, {
      get(_target, prop: string) {
        if (prop === 'then') {
          return (resolve: (value: unknown) => void) => {
            const update = ops.find(([name]) => name === 'update');
            if (update) {
              updates.push(update[1][0] as Record<string, unknown>);
              return resolve({ error: null });
            }
            if (table === 'coproprietaires') {
              return resolve({ data: [{ email: 'A@x.fr' }, { email: 'a@x.fr ' }, { email: 'b@x.fr' }, { email: null }], error: null });
            }
            if (ops.some(([name]) => name === 'maybeSingle')) return resolve({ data: { syndic_id: currentSyndic }, error: null });
            const step: Step = ops.some(([name, args]) => name === 'is' && args[0] === 'orphan_notified_at') ? 'notify'
              : ops.some(([name, args]) => name === 'is' && args[0] === 'orphan_reminded_at') ? 'remind' : 'delete';
            filters.push(...ops.filter(([name]) => name === 'lte').map(([, args]) => `${step}:${args.join('<=')}`));
            return resolve({ data: step === due ? [copro] : [], error: null });
          };
        }
        return (...args: unknown[]) => {
          ops.push([prop, args]);
          return builder;
        };
      },
    });
    return builder;
  };
  return { admin: { from } as unknown as SupabaseClient, updates, filters };
}

describe('copropriétés sans syndic', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.batch.mockResolvedValue({ data: { data: [{ id: 'm1' }, { id: 'm2' }] }, error: null });
    mocks.deleteData.mockResolvedValue({ ok: true });
  });

  it('prévient chaque copropriétaire séparément, une seule fois par adresse', async () => {
    const { admin, updates } = makeAdmin('notify');
    const result = await processOrphanedCopros(admin, now);

    expect(result).toMatchObject({ notified: 1, deleted: 0, error: null });
    expect(mocks.batch.mock.calls[0][0].map((mail: { to: string }) => mail.to)).toEqual(['a@x.fr', 'b@x.fr']);
    expect(updates).toEqual([{ orphan_notified_at: now.toISOString() }]);
  });

  it('ne fait pas courir le délai quand aucun e-mail n’est parti', async () => {
    mocks.batch.mockResolvedValue({ data: null, error: { message: 'panne' } });
    const { admin, updates } = makeAdmin('notify');
    const result = await processOrphanedCopros(admin, now);

    expect(result.notified).toBe(0);
    expect(updates).toEqual([]);
  });

  it('ne supprime qu’à 90 jours du premier message et 30 jours du rappel', async () => {
    const { admin, filters } = makeAdmin('delete');
    const result = await processOrphanedCopros(admin, now);

    expect(result.deleted).toBe(1);
    expect(filters).toEqual(expect.arrayContaining([
      'delete:orphan_notified_at<=2027-01-01T00:00:00.000Z',
      'delete:orphan_reminded_at<=2027-03-02T00:00:00.000Z',
    ]));
    // Un rappel tardif repousse la date annoncée.
    expect(orphanDeletionDate(new Date('2027-01-01T00:00:00Z'), new Date('2027-03-20T00:00:00Z')).toISOString())
      .toBe('2027-04-19T00:00:00.000Z');
  });

  it('ne supprime pas une copropriété qui vient de retrouver un syndic', async () => {
    const { admin } = makeAdmin('delete', 'nouveau-syndic');
    await processOrphanedCopros(admin, now);

    expect(mocks.deleteData).not.toHaveBeenCalled();
  });
});
