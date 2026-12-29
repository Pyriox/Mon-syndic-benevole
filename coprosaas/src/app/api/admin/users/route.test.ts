import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const { createClient, createAdminClient, isAdminUser, sendEmail, trackResendSendResult } = vi.hoisted(() => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  isAdminUser: vi.fn(),
  sendEmail: vi.fn(),
  trackResendSendResult: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient }));
vi.mock('@/lib/admin-config', () => ({ isAdminUser }));
vi.mock('@/lib/user-event-log', () => ({ logAdminAction: vi.fn() }));
vi.mock('@/lib/email-delivery', () => ({ trackResendSendResult }));
vi.mock('resend', () => ({ Resend: class { emails = { send: sendEmail }; } }));

import { PATCH, POST } from './route';

const TARGET = '123e4567-e89b-12d3-a456-426614174000';

function request(body: object, method = 'PATCH') {
  return new Request('http://localhost/api/admin/users', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as NextRequest;
}

describe('POST /api/admin/users', () => {
  const generateLink = vi.fn();
  const insertAdmin = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'admin', email: 'admin@example.fr' } } }) } });
    isAdminUser.mockResolvedValue(true);
    sendEmail.mockResolvedValue({ data: { id: 'msg-1' }, error: null });
    trackResendSendResult.mockResolvedValue({ ok: true, errorMessage: null });
    generateLink.mockResolvedValue({ data: { properties: { hashed_token: 'hash-1', action_link: 'https://supabase/verify' } }, error: null });
    insertAdmin.mockResolvedValue({ error: null });
    createAdminClient.mockReturnValue({
      auth: { admin: { generateLink } },
      from: (table: string) => {
        if (table !== 'admin_users') throw new Error(`Unexpected table ${table}`);
        return {
          select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ maybeSingle: vi.fn().mockResolvedValue({ data: null }) }) }),
          insert: insertAdmin,
        };
      },
    });
  });

  it('envoie réellement l’e-mail de réinitialisation du mot de passe', async () => {
    const response = await POST(request({ action: 'reset_password', email: ' Alice@Example.fr ' }, 'POST'));
    expect(response.status).toBe(200);
    expect(generateLink).toHaveBeenCalledWith({ type: 'recovery', email: 'alice@example.fr' });
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'alice@example.fr',
      html: expect.stringContaining('/auth/confirm?token_hash=hash-1&type=recovery'),
    }));
  });

  it('renvoie une erreur quand l’envoi du mot de passe échoue', async () => {
    trackResendSendResult.mockResolvedValue({ ok: false, errorMessage: 'Resend indisponible' });
    const response = await POST(request({ action: 'reset_password', email: 'alice@example.fr' }, 'POST'));
    expect(response.status).toBe(500);
  });

  it('renseigne le rôle lors de l’attribution des droits admin', async () => {
    const response = await POST(request({ action: 'toggle_admin', userId: TARGET }, 'POST'));
    expect(response.status).toBe(200);
    expect(insertAdmin).toHaveBeenCalledWith({ user_id: TARGET, role: 'super_admin' });
  });

  it('refuse un corps invalide ou un userId qui n’est pas un uuid', async () => {
    const invalidJson = new Request('http://localhost/api/admin/users', { method: 'POST', body: 'oops' }) as NextRequest;
    expect((await POST(invalidJson)).status).toBe(400);
    expect((await POST(request({ action: 'toggle_admin', userId: 'target' }, 'POST'))).status).toBe(400);
    expect(insertAdmin).not.toHaveBeenCalled();
  });
});

describe('POST /api/admin/users — renvoi groupé', () => {
  const generateLink = vi.fn();
  const getUserById = vi.fn();
  const ids = [TARGET, '223e4567-e89b-12d3-a456-426614174000', '323e4567-e89b-12d3-a456-426614174000'];

  beforeEach(() => {
    vi.clearAllMocks();
    createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'admin', email: 'admin@example.fr' } } }) } });
    isAdminUser.mockResolvedValue(true);
    sendEmail.mockResolvedValue({ data: { id: 'msg' }, error: null });
    generateLink.mockResolvedValue({ data: { properties: { hashed_token: 'h', action_link: 'x' } }, error: null });
    createAdminClient.mockReturnValue({ auth: { admin: { generateLink, getUserById } } });
  });

  it('n’envoie qu’aux comptes non vérifiés et rapporte les échecs par compte', async () => {
    getUserById
      .mockResolvedValueOnce({ data: { user: { email: 'a@example.fr', email_confirmed_at: null } } })
      .mockResolvedValueOnce({ data: { user: { email: 'b@example.fr', email_confirmed_at: '2026-01-01' } } })
      .mockResolvedValueOnce({ data: { user: { email: 'c@example.fr', email_confirmed_at: null } } });
    trackResendSendResult
      .mockResolvedValueOnce({ ok: true, errorMessage: null })
      .mockResolvedValueOnce({ ok: false, errorMessage: 'quota' });

    const response = await POST(request({ action: 'bulk_resend_confirmation', userIds: ids }, 'POST'));

    expect(await response.json()).toMatchObject({ sent: 1, skipped: 1, failures: [{ email: 'c@example.fr', error: 'quota' }] });
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it('renvoie la bienvenue sans effacer l’historique du compte', async () => {
    // Le client simulé n'a pas de `from` : toute suppression en base ferait échouer la requête.
    getUserById.mockResolvedValue({ data: { user: { email: 'a@example.fr', email_confirmed_at: '2026-01-01' } } });
    trackResendSendResult.mockResolvedValue({ ok: true, errorMessage: null });

    const response = await POST(request({ action: 'resend_welcome', email: 'a@example.fr', userId: TARGET }, 'POST'));

    expect(response.status).toBe(200);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('refuse une sélection vide, mal formée ou trop grande sans rien envoyer', async () => {
    for (const userIds of [[], ['x'], Array.from({ length: 26 }, (_, i) => `123e4567-e89b-12d3-a456-4266141740${String(i).padStart(2, '0')}`)]) {
      expect((await POST(request({ action: 'bulk_resend_confirmation', userIds }, 'POST'))).status).toBe(400);
    }
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/admin/users', () => {
  const updateUserById = vi.fn();
  const upsertProfile = vi.fn();
  const updateFiches = vi.fn();
  const updateFichesEq = vi.fn();
  const selectFichesEq = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'admin', email: 'admin@example.fr' } } }) } });
    isAdminUser.mockResolvedValue(true);
    updateUserById.mockResolvedValue({ error: null });
    upsertProfile.mockResolvedValue({ error: null });
    updateFichesEq.mockResolvedValue({ error: null });
    updateFiches.mockReturnValue({ eq: updateFichesEq });
    selectFichesEq.mockResolvedValue({ data: [{ id: 'fiche-1' }, { id: 'fiche-2' }], error: null });
    createAdminClient.mockReturnValue({
      auth: { admin: {
        getUserById: vi.fn().mockResolvedValue({ data: { user: { user_metadata: { role: 'syndic' } } }, error: null }),
        updateUserById,
      } },
      from: (table: string) => {
        if (table === 'coproprietaires') return { select: vi.fn().mockReturnValue({ eq: selectFichesEq }), update: updateFiches };
        if (table === 'profiles') return { upsert: upsertProfile };
        throw new Error(`Unexpected table ${table}`);
      },
    });
  });

  it('refuse les utilisateurs non administrateurs', async () => {
    isAdminUser.mockResolvedValue(false);
    expect((await PATCH(request({ userId: TARGET, nom: 'Martin' }))).status).toBe(403);
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('synchronise les champs modifiés sur les fiches liées et le profil', async () => {
    const response = await PATCH(request({ userId: TARGET, prenom: ' Alice ', fullName: 'Alice Martin', telephone: '0102030405', adresse: ' 1 rue A ', solde: 999 }));
    expect(response.status).toBe(200);
    expect(updateUserById).toHaveBeenCalledWith(TARGET, { user_metadata: { role: 'syndic', prenom: 'Alice', full_name: 'Alice Martin', phone: '0102030405', telephone: '0102030405' } });
    expect(upsertProfile).toHaveBeenCalledWith({ id: TARGET, prenom: 'Alice', full_name: 'Alice Martin' }, { onConflict: 'id' });
    expect(updateFiches).toHaveBeenCalledWith({ prenom: 'Alice', telephone: '0102030405', adresse: '1 rue A' });
    expect(updateFichesEq).toHaveBeenCalledWith('user_id', TARGET);
  });

  it('refuse les coordonnées sans fiche liée avant toute modification', async () => {
    selectFichesEq.mockResolvedValue({ data: [], error: null });
    expect((await PATCH(request({ userId: TARGET, adresse: '1 rue A' }))).status).toBe(409);
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('signale un échec de synchronisation des fiches', async () => {
    updateFichesEq.mockResolvedValue({ error: { message: 'base indisponible' } });
    const response = await PATCH(request({ userId: TARGET, telephone: '0102030405' }));
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('synchronisation des fiches impossible') });
  });
});
