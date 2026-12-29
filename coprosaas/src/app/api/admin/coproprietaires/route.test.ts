import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getRequestAdmin: vi.fn(),
  logAdminAction: vi.fn(),
  setBalance: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('@/lib/admin-request', () => ({ getRequestAdmin: mocks.getRequestAdmin }));
vi.mock('@/lib/user-event-log', () => ({ logAdminAction: mocks.logAdminAction }));
vi.mock('@/lib/coproprietaire-balance', () => ({ setCoproprietaireBalanceManually: mocks.setBalance }));
vi.mock('@/lib/actions/revalidate-copro-finance', () => ({ revalidateCoproFinance: mocks.revalidate }));

import { PATCH } from './route';

const ID = '123e4567-e89b-12d3-a456-426614174000';
const COPRO = '223e4567-e89b-12d3-a456-426614174000';

function request(body: object) {
  return new Request('http://localhost/api/admin/coproprietaires', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ coproprietaireId: ID, ...body }),
  }) as NextRequest;
}

describe('PATCH /api/admin/coproprietaires', () => {
  const update = vi.fn();
  let admin: object;

  beforeEach(() => {
    vi.clearAllMocks();
    update.mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) });
    const fiche = { user_id: null, copropriete_id: COPRO, solde: 100, nom: 'Durand' };
    admin = {
      from: () => ({
        select: () => ({ eq: () => ({ single: vi.fn().mockResolvedValue({ data: fiche, error: null }) }) }),
        update,
      }),
    };
    mocks.getRequestAdmin.mockResolvedValue({ user: { id: 'admin-id', email: 'admin@example.fr' }, admin });
    mocks.setBalance.mockResolvedValue({ error: null });
  });

  it('exige un motif pour changer le solde, sans rien écrire', async () => {
    const response = await PATCH(request({ solde: 150, nom: 'Martin' }));

    expect(response.status).toBe(422);
    expect(mocks.setBalance).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('corrige le solde par l’historique et jamais par écriture directe', async () => {
    const response = await PATCH(request({ solde: 150, solde_reason: 'Erreur de saisie', nom: 'Martin' }));

    expect(response.status).toBe(200);
    expect(mocks.setBalance).toHaveBeenCalledWith(admin, expect.objectContaining({
      coproprietaireId: ID, newBalance: 150, reason: 'Erreur de saisie', createdBy: 'admin-id',
    }));
    expect(update).toHaveBeenCalledWith({ nom: 'Martin' });
    expect(mocks.logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'warning',
      metadata: expect.objectContaining({ motif: 'Erreur de saisie', before: { nom: 'Durand', solde: 100 } }),
    }));
  });

  it('ne touche pas à l’identifiant de connexion quand l’e-mail de la fiche n’a pas changé', async () => {
    const updateUserById = vi.fn().mockResolvedValue({ error: null });
    const fiche = { user_id: 'compte', copropriete_id: COPRO, solde: 0, nom: 'Durand', email: 'ancienne@example.fr', telephone: null };
    mocks.getRequestAdmin.mockResolvedValue({
      user: { id: 'admin-id', email: 'admin@example.fr' },
      admin: {
        from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: fiche, error: null }) }) }), update }),
        auth: { admin: { updateUserById } },
      },
    });

    // La fiche porte une adresse périmée ; seul le téléphone est corrigé.
    const response = await PATCH(request({ email: 'Ancienne@example.fr', nom: 'Durand', telephone: '0102030405' }));

    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ telephone: '0102030405' });
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('ignore un solde identique', async () => {
    const response = await PATCH(request({ solde: 100 }));

    expect(response.status).toBe(200);
    expect(mocks.setBalance).not.toHaveBeenCalled();
  });

  it('ne modifie pas la fiche quand la correction du solde échoue', async () => {
    mocks.setBalance.mockResolvedValue({ error: { message: 'RPC en échec' } });
    const response = await PATCH(request({ solde: 150, solde_reason: 'Motif', nom: 'Martin' }));

    expect(response.status).toBe(500);
    expect(update).not.toHaveBeenCalled();
  });
});
