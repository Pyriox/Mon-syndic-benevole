// ============================================================
// API Admin — gestion des utilisateurs
// Toutes les actions requièrent d'être authentifié en tant qu'admin
//
// DELETE /api/admin/users?userId=xxx         → supprimer un utilisateur
// POST   /api/admin/users  { action, ... }   → action unitaire, ou
//        { action: 'bulk_resend_confirmation', userIds } → renvoi groupé
// PATCH  /api/admin/users  { userId, ...coordonnées } → modifier le compte et ses fiches liées
//
// La logique de chaque action est dans ./_actions.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/admin-request';
import { asTrimmedString, isSafeId, isUuid, readJsonObject } from '@/lib/api-body';
import { cancelInvitation, forceConfirm, toggleAdmin, toggleMarketing, toggleRole, toggleSuspend } from './_actions/account';
import { deleteUser } from './_actions/delete-user';
import { BULK_CONFIRMATION_LIMIT, bulkResendConfirmation, resendConfirmation, resendWelcome, resetPassword } from './_actions/emails';
import { fail, type ActionContext } from './_actions/shared';
import { updateUser } from './_actions/update-user';

export const maxDuration = 60;

const ACTIONS = new Map<string, (context: ActionContext) => Promise<NextResponse>>([
  ['resend_welcome', resendWelcome],
  ['resend_confirmation', resendConfirmation],
  ['reset_password', resetPassword],
  ['force_confirm', forceConfirm],
  ['cancel_invitation', cancelInvitation],
  ['toggle_role', toggleRole],
  ['toggle_admin', toggleAdmin],
  ['toggle_suspend', toggleSuspend],
  ['toggle_marketing', toggleMarketing],
]);

// ── DELETE : supprimer un utilisateur ────────────────────────
export async function DELETE(request: NextRequest) {
  const context = await getRequestAdmin();
  if (!context) return fail('Non autorisé', 403);

  const userId = request.nextUrl.searchParams.get('userId')?.trim() ?? '';
  if (!isUuid(userId)) return fail('userId requis', 400);
  if (userId === context.user.id) return fail('Suppression de votre propre compte interdite', 400);

  return deleteUser(context.admin, context.user, userId);
}

// ── POST : actions sur un ou plusieurs utilisateurs ──────────
export async function POST(request: NextRequest) {
  const context = await getRequestAdmin();
  if (!context) return fail('Non autorisé', 403);

  const body = await readJsonObject(request);
  if (!body) return fail('Requête invalide', 400);
  const action = asTrimmedString(body.action);

  if (action === 'bulk_resend_confirmation') {
    const userIds = Array.isArray(body.userIds) ? [...new Set(body.userIds)] : [];
    if (userIds.length === 0 || userIds.length > BULK_CONFIRMATION_LIMIT || !userIds.every(isUuid)) {
      return fail(`Sélectionnez entre 1 et ${BULK_CONFIRMATION_LIMIT} comptes`, 400);
    }
    return bulkResendConfirmation(context.admin, context.user, userIds as string[]);
  }

  const email = asTrimmedString(body.email);
  const userId = asTrimmedString(body.userId);
  // Les invitations n'ont pas forcément un identifiant uuid ; les comptes, si.
  if (userId && !(action === 'cancel_invitation' ? isSafeId(userId) : isUuid(userId))) {
    return fail('userId invalide', 400);
  }

  const handler = ACTIONS.get(action);
  if (!handler) return fail('Action inconnue', 400);
  return handler({ admin: context.admin, requester: context.user, email, userId });
}

// ── PATCH : modifier email et/ou nom d’un utilisateur ────────
export async function PATCH(request: NextRequest) {
  const context = await getRequestAdmin();
  if (!context) return fail('Non autorisé', 403);

  const body = await readJsonObject(request);
  if (!body) return fail('Requête invalide', 400);
  const userId = asTrimmedString(body.userId);
  if (!isUuid(userId)) return fail('userId requis', 400);

  return updateUser(context.admin, context.user, userId, body);
}
