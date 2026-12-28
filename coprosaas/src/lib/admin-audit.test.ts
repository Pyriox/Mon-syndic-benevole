import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/admin-auth-users', () => ({ findAdminAuthUserByEmail: vi.fn() }));

import { buildAuditClauses, describeAuditRows, parseAdminAuditFilters, type AuditRow } from './admin-audit';

const ID = '123e4567-e89b-12d3-a456-426614174000';
const noTarget = { userId: null, coproIds: [] };
const filters = (values: Record<string, string>) => parseAdminAuditFilters((key) => values[key]);

describe('journal d’audit', () => {
  it('neutralise la syntaxe PostgREST saisie et les valeurs inconnues', () => {
    const parsed = filters({ q: 'x%),id.not.is.null', admin: 'A@B.fr",(', action: 'login_success', period: '365' });

    expect(parsed).toEqual({ q: 'x id.not.is.null', admin: 'a@b.fr', action: '', period: '30' });
    expect(buildAuditClauses(parsed, noTarget)).toHaveLength(2);
  });

  it('limite toujours le journal aux actions admin et aux sessions de support', () => {
    expect(buildAuditClauses(filters({}), noTarget)).toEqual(['metadata->>scope.eq.admin,metadata->>impersonatedBy.not.is.null']);
    expect(buildAuditClauses(filters({ admin: 'a@b.fr' }), noTarget)).toEqual([
      'and(metadata->>scope.eq.admin,user_email.eq."a@b.fr"),metadata->>impersonatedBy.eq."a@b.fr"',
    ]);
  });

  it('cherche une cible par identifiant ou par compte et copropriétés résolus', () => {
    const byId = buildAuditClauses(filters({ q: ID }), noTarget)[1];
    expect(byId).toContain(`copropriete_id.eq.${ID}`);
    expect(byId).toContain(`metadata->>targetUserId.eq.${ID}`);

    const byName = buildAuditClauses(filters({ q: 'lilas' }), { userId: 'u1', coproIds: ['c1', 'c2'] })[1];
    expect(byName).not.toContain('copropriete_id.eq.');
    expect(byName).toContain('metadata->>targetUserId.eq.u1');
    expect(byName).toContain('copropriete_id.in.(c1,c2)');
  });

  it('attribue une action de support à l’admin et la rattache au compte visé', async () => {
    const admin = {
      auth: { admin: { getUserById: vi.fn().mockResolvedValue({ data: { user: { email: 'client@example.fr' } } }) } },
    } as never;
    const row = {
      user_id: ID, user_email: 'client@example.fr', copropriete_id: null,
      metadata: { impersonatedBy: 'admin@example.fr', nom: 'x' },
    } as unknown as AuditRow;

    const [entry] = await describeAuditRows(admin, [row]);

    expect(entry.actor).toBe('admin@example.fr');
    expect(entry.targetUser).toEqual({ id: ID, email: 'client@example.fr' });
    expect(entry.details).toEqual({ nom: 'x' });
  });
});
