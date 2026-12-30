import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('resend', () => ({ Resend: class {} }));
vi.mock('@/lib/email-suppression', () => ({ getSuppressedEmails: vi.fn(async () => new Set()) }));

type Delivery = { id: string; recipient_email: string; copropriete_id: string | null; ag_id: string | null; template_key: string; status: string; provider_message_id: string };

let delivery: Delivery;
let insertedEvents: Array<Record<string, unknown>>;
let knownEventIds: Set<string>;
const deliveryUpdates: Array<{ values: Record<string, unknown>; guardedColumn: string | null }> = [];

function makeClient() {
  return {
    from(table: string) {
      if (table === 'email_deliveries') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: delivery }) }) }),
          update: (values: Record<string, unknown>) => ({
            eq: () => {
              const record = { values, guardedColumn: null as string | null };
              deliveryUpdates.push(record);
              return Object.assign(Promise.resolve({ error: null }), {
                is: (column: string) => {
                  record.guardedColumn = column;
                  return Promise.resolve({ error: null });
                },
              });
            },
          }),
        };
      }
      return {
        upsert: (row: Record<string, unknown>) => ({
          select: async () => {
            const eventId = row.provider_event_id as string;
            if (knownEventIds.has(eventId)) return { data: [], error: null };
            knownEventIds.add(eventId);
            insertedEvents.push(row);
            return { data: [{ id: 'event_1' }], error: null };
          },
        }),
        insert: async (row: Record<string, unknown>) => {
          insertedEvents.push(row);
          return { error: null };
        },
      };
    },
  };
}

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => makeClient() }));

describe('applyProviderEvent', () => {
  beforeEach(() => {
    vi.resetModules();
    deliveryUpdates.length = 0;
    insertedEvents = [];
    knownEventIds = new Set();
    delivery = {
      id: 'delivery_1',
      recipient_email: 'copro@example.com',
      copropriete_id: null,
      ag_id: null,
      template_key: 'appel_avis',
      status: 'opened',
      provider_message_id: 'email_1',
    };
  });

  const base = { providerMessageId: 'email_1', payload: {}, createdAt: '2026-12-30T10:00:00.000Z' };

  it('ne fait pas régresser un envoi ouvert quand « livré » arrive en retard, mais complète sa date', async () => {
    const { applyProviderEvent } = await import('@/lib/email-delivery');
    const result = await applyProviderEvent({ ...base, providerEvent: 'email.delivered', eventId: 'evt_1' });

    expect(result.applied).toBe(false);
    expect(deliveryUpdates).toHaveLength(1);
    expect(deliveryUpdates[0].values).toEqual({ delivered_at: '2026-12-30T10:00:00.000Z' });
    expect(deliveryUpdates[0].guardedColumn).toBe('delivered_at');
  });

  it('applique une progression de statut avec la date de l’événement', async () => {
    delivery.status = 'sent';
    const { applyProviderEvent } = await import('@/lib/email-delivery');
    const result = await applyProviderEvent({ ...base, providerEvent: 'email.delivered', eventId: 'evt_2' });

    expect(result.applied).toBe(true);
    expect(deliveryUpdates[0].values).toMatchObject({ status: 'delivered', delivered_at: '2026-12-30T10:00:00.000Z' });
  });

  it('ignore le rejeu d’un événement déjà traité', async () => {
    delivery.status = 'sent';
    const { applyProviderEvent } = await import('@/lib/email-delivery');
    await applyProviderEvent({ ...base, providerEvent: 'email.delivered', eventId: 'evt_3' });
    deliveryUpdates.length = 0;
    const replay = await applyProviderEvent({ ...base, providerEvent: 'email.delivered', eventId: 'evt_3' });

    expect(replay.applied).toBe(false);
    expect(deliveryUpdates).toHaveLength(0);
    expect(insertedEvents).toHaveLength(1);
  });

  it('un rebond n’est jamais planifié pour relance', async () => {
    delivery.status = 'sent';
    const { applyProviderEvent } = await import('@/lib/email-delivery');
    await applyProviderEvent({ ...base, providerEvent: 'email.bounced', eventId: 'evt_4', payload: { bounce: { message: 'Mailbox unavailable' } } });

    expect(deliveryUpdates[0].values).toMatchObject({ status: 'bounced', next_retry_at: null, last_error: 'Mailbox unavailable' });
  });
});
