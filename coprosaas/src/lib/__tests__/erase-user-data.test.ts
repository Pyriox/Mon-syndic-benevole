import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  anonymizedEmailFor,
  eraseUserPersonalData,
  RETAINED_BILLING_EVENT_TYPES,
} from '../erase-user-data';

type Op = [string, unknown[]];

function makeAdmin(failingTable?: string) {
  const calls: Array<{ table: string; ops: Op[] }> = [];

  const from = (table: string) => {
    const entry = { table, ops: [] as Op[] };
    calls.push(entry);
    const builder: unknown = new Proxy(
      {},
      {
        get(_target, prop: string) {
          if (prop === 'then') {
            return (resolve: (value: { error: { message: string } | null }) => void) =>
              resolve({ error: table === failingTable ? { message: 'boom' } : null });
          }
          return (...args: unknown[]) => {
            entry.ops.push([prop, args]);
            return builder;
          };
        },
      },
    );
    return builder;
  };

  return { admin: { from } as unknown as SupabaseClient, calls };
}

describe('eraseUserPersonalData', () => {
  it('supprime journaux (hors actions admin), e-mails non probants et tickets, et pseudonymise la facturation', async () => {
    const { admin, calls } = makeAdmin();

    const result = await eraseUserPersonalData(admin, {
      userId: 'user-1',
      email: 'Jean@Example.com',
      reason: 'user_request',
    });

    expect(result).toEqual({ ok: true, errors: [] });

    const tables = calls.map((c) => c.table);
    expect(tables).toEqual(
      expect.arrayContaining(['user_events', 'email_deliveries', 'support_tickets']),
    );

    const placeholder = anonymizedEmailFor('user-1');
    const eventDeletes = calls.filter((c) => c.table === 'user_events' && c.ops.some(([op]) => op === 'delete'));
    expect(eventDeletes).toHaveLength(2);
    for (const call of eventDeletes) {
      expect(call.ops).toContainEqual(['not', ['event_type', 'like', 'admin\\_%']]);
    }

    const anonymize = calls.find((c) => c.ops.some(([op]) => op === 'update'));
    expect(anonymize?.ops).toContainEqual(['update', [{ user_email: placeholder, user_id: null }]]);
    expect(anonymize?.ops).toContainEqual(['in', ['event_type', [...RETAINED_BILLING_EVENT_TYPES]]]);

    const mail = calls.find((c) => c.table === 'email_deliveries');
    expect(mail?.ops).toContainEqual(['eq', ['recipient_email', 'jean@example.com']]);

    const trace = calls.filter((c) => c.table === 'user_events').pop();
    expect(trace?.ops[0]).toEqual([
      'insert',
      [expect.objectContaining({ event_type: 'account_erased', user_email: placeholder, user_id: null })],
    ]);
  });

  it('signale les erreurs et n\u2019\u00e9crit pas de trace d\u2019effacement', async () => {
    const { admin, calls } = makeAdmin('support_tickets');

    const result = await eraseUserPersonalData(admin, {
      userId: 'user-2',
      email: null,
      reason: 'dormant_account',
    });

    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain('support_tickets');
    expect(calls.some((c) => c.ops.some(([op]) => op === 'insert'))).toBe(false);
    expect(calls.some((c) => c.table === 'email_deliveries')).toBe(false);
  });

  it('g\u00e9n\u00e8re un e-mail pseudonymis\u00e9 stable et non identifiant', () => {
    expect(anonymizedEmailFor('user-1')).toBe(anonymizedEmailFor('user-1'));
    expect(anonymizedEmailFor('user-1')).toMatch(/^deleted-[0-9a-f]{16}@anonymise\.invalid$/);
    expect(anonymizedEmailFor('user-1')).not.toContain('user-1');
  });
});
