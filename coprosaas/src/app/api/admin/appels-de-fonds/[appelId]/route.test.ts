import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  isAdminUser: vi.fn(),
  revalidate: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock('@/lib/admin-config', () => ({ isAdminUser: mocks.isAdminUser }));
vi.mock('@/lib/actions/revalidate-copro-finance', () => ({ revalidateCoproFinance: mocks.revalidate }));
import { POST } from './route';

function request(body: unknown) {
  return new Request('http://localhost/api/admin/appels-de-fonds/appel', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }) as NextRequest;
}
const context = { params: Promise.resolve({ appelId: 'appel' }) };
const poste = { libelle: 'Entretien', categorie: 'entretien', montant: 100.25, repartition_type: 'generale', repartition_cible: null };

describe('POST /api/admin/appels-de-fonds/[appelId]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'admin', email: 'admin@example.fr' } } }) } });
    mocks.isAdminUser.mockResolvedValue(true);
    mocks.rpc.mockResolvedValue({ data: 'copro', error: null });
    mocks.revalidate.mockResolvedValue(undefined);
    mocks.createAdminClient.mockReturnValue({ rpc: mocks.rpc, from: mocks.from });
  });

  it('refuse un utilisateur non administrateur', async () => {
    mocks.isAdminUser.mockResolvedValue(false);
    expect((await POST(request({ action: 'delete' }), context)).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('transmet la suppression à la transaction et invalide les caches', async () => {
    expect((await POST(request({ action: 'delete' }), context)).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('admin_manage_appel', expect.objectContaining({ p_appel_id: 'appel', p_admin_id: 'admin', p_action: 'delete' }));
    expect(mocks.revalidate).toHaveBeenCalledWith('copro');
  });

  it('affiche explicitement le refus de suppression en présence de paiements', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'APPEL_HAS_PAYMENTS' } });
    const response = await POST(request({ action: 'delete' }), context);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain('paiements');
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });

  it('signale un échec du cache sans faire croire que la transaction a échoué', async () => {
    mocks.revalidate.mockRejectedValue(new Error('cache indisponible'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await POST(request({ action: 'cancel' }), context);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, warning: expect.stringContaining('enregistrée') });
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('recalcule le total et le fonds de travaux à partir des postes', async () => {
    const response = await POST(request({
      action: 'edit', titre: ' Appel ', dateEcheance: '2027-01-15',
      postes: [poste, { ...poste, libelle: 'Fonds de travaux', categorie: 'fonds_travaux_alur', montant: 20.10 }],
    }), context);
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('admin_manage_appel', expect.objectContaining({
      p_titre: 'Appel', p_date_echeance: '2027-01-15', p_edit_budget: true, p_montant_total: 120.35, p_montant_fonds_travaux: 20.1,
    }));
  });

  it('rejette les montants invalides et les dates impossibles', async () => {
    expect((await POST(request({ action: 'edit', titre: 'Appel', dateEcheance: '2027-02-31' }), context)).status).toBe(400);
    expect((await POST(request({ action: 'edit', titre: 'Appel', dateEcheance: '2027-01-01', postes: [{ ...poste, montant: 1.001 }] }), context)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('rejette une clé de répartition qui ne correspond à aucun groupe', async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === 'appels_de_fonds') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { copropriete_id: 'copro' }, error: null }) }) }) };
      return { select: () => ({ eq: async () => ({ data: [{ id: 'lot', coproprietaire_id: 'cp', tantiemes: 100, groupes_repartition: ['A'], tantiemes_groupes: {} }], error: null }) }) };
    });
    const response = await POST(request({ action: 'edit', titre: 'Appel', dateEcheance: '2027-01-01', postes: [{ ...poste, repartition_type: 'groupe', repartition_cible: 'B' }] }), context);
    expect(response.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
