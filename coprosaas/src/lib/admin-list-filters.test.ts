import { describe, expect, it } from 'vitest';
import { applyAdminEmailFilters, buildEmailSearchClause, COPRO_LIST_DEFAULTS, emailStatusesFor, parseAdminCoprosFilters, parseAdminEmailsFilters } from './admin-list-filters';
import { buildAdminListHref } from './admin-list-params';

const getter = (values: Record<string, string>) => (key: string) => values[key];

describe('filtres des listes admin', () => {
  it('retire de la recherche les caractères qui modifieraient la clause PostgREST', () => {
    const clause = buildEmailSearchClause('a),status.eq.failed,(b%')!;
    expect(clause.split(',')).toHaveLength(6);
    expect(clause).not.toMatch(/[()]/);
    expect(buildEmailSearchClause(',()')).toBeNull();
  });

  it('regroupe les incidents e-mail sous le statut « trouble »', () => {
    expect(emailStatusesFor(parseAdminEmailsFilters(getter({ status: 'trouble' })).status)).toEqual(['failed', 'bounced', 'complained']);
    expect(emailStatusesFor(parseAdminEmailsFilters(getter({ status: 'n/a' })).status)).toBeNull();
  });

  it('ne retient que des filtres d’e-mails bien formés', () => {
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    expect(parseAdminEmailsFilters(getter({ template: 'appel_avis', period: '30', copro: uuid, user: uuid, sort: 'asc' })))
      .toMatchObject({ template: 'appel_avis', period: '30', copro: uuid, user: uuid, sort: 'asc' });
    expect(parseAdminEmailsFilters(getter({ template: 'a,b)', period: '5', copro: 'x', user: "' or 1=1", sort: 'zzz' })))
      .toMatchObject({ template: '', period: 'all', copro: '', user: '', sort: 'desc' });
  });

  it('applique tous les filtres d’e-mails à la requête, « À traiter » excluant les incidents traités', () => {
    const calls: Array<[string, ...unknown[]]> = [];
    const query = new Proxy({}, {
      get: (_target, method: string) => (...args: unknown[]) => {
        calls.push([method, ...args]);
        return query;
      },
    }) as unknown as Parameters<typeof applyAdminEmailFilters>[0];
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    const now = Date.parse('2026-12-30T12:00:00Z');

    applyAdminEmailFilters(query, parseAdminEmailsFilters(getter({ status: 'trouble', template: 'appel_avis', period: '7', copro: uuid })), now);

    expect(calls).toContainEqual(['in', 'status', ['failed', 'bounced', 'complained']]);
    expect(calls).toContainEqual(['is', 'acknowledged_at', null]);
    expect(calls).toContainEqual(['eq', 'template_key', 'appel_avis']);
    expect(calls).toContainEqual(['eq', 'copropriete_id', uuid]);
    expect(calls).toContainEqual(['gte', 'created_at', '2026-12-23T12:00:00.000Z']);
  });

  it('écarte les plans et tris inconnus', () => {
    expect(parseAdminCoprosFilters(getter({ plan: 'x', sort: 'x', order: 'x' })))
      .toMatchObject({ plan: '', sort: 'status', order: 'desc' });
  });

  it('conserve le tri demandé après un aller-retour par l’URL', () => {
    const href = buildAdminListHref('/admin/coproprietes', { sort: 'created', order: 'desc' }, COPRO_LIST_DEFAULTS);
    const params = new URLSearchParams(href.split('?')[1]);

    expect(parseAdminCoprosFilters((key) => params.get(key)).sort).toBe('created');
  });
});
