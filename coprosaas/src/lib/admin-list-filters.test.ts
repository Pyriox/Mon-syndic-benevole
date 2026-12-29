import { describe, expect, it } from 'vitest';
import { buildEmailSearchClause, COPRO_LIST_DEFAULTS, emailStatusesFor, parseAdminCoprosFilters, parseAdminEmailsFilters } from './admin-list-filters';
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
