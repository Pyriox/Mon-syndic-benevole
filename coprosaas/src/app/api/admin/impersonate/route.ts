// ============================================================
// API Admin — génération d'un lien de session de support (impersonation)
// POST /api/admin/impersonate  { email }
// Retourne { link } — lien /auth/support à usage unique (15 min)
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/admin-request';
import { findAdminAuthUserByEmail } from '@/lib/admin-auth-users';
import { isAdminUser } from '@/lib/admin-config';
import { getClientIp, rateLimit } from '@/lib/rate-limit';
import { sealSupportLink, SUPPORT_LINK_TTL_MS } from '@/lib/support-session';
import { logAdminAction } from '@/lib/user-event-log';

export async function POST(request: NextRequest) {
  const context = await getRequestAdmin();
  if (!context) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
  }
  const { user, admin } = context;

  let body: { email?: string };
  try {
    body = await request.json() as { email?: string };
  } catch {
    return NextResponse.json({ error: 'Requête invalide' }, { status: 400 });
  }
  const normalizedEmail = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';

  if (!normalizedEmail) {
    return NextResponse.json({ error: 'Email invalide' }, { status: 400 });
  }

  const ip = getClientIp(request);
  if (!await rateLimit(`admin-impersonate:${user.id}:${ip}`, 10, 10 * 60_000)) {
    return NextResponse.json({ error: 'Trop de tentatives. Réessayez dans 10 minutes.' }, { status: 429 });
  }

  // Empêcher l'impersonation d'un autre administrateur
  const targetUser = await findAdminAuthUserByEmail(admin, normalizedEmail);
  // generateLink créerait un compte pour une adresse inconnue : on refuse.
  if (!targetUser) {
    return NextResponse.json({ error: 'Aucun compte pour cet e-mail' }, { status: 404 });
  }
  if (await isAdminUser(targetUser.id, admin)) {
    return NextResponse.json({ error: 'Email invalide ou protégé' }, { status: 400 });
  }

  const { data, error } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email: normalizedEmail,
  });

  if (error || !data?.properties?.hashed_token) {
    return NextResponse.json(
      { error: error?.message ?? 'Impossible de générer le lien' },
      { status: 500 }
    );
  }

  // Le jeton n'est jamais remis en clair : seul /auth/support peut l'utiliser, en marquant la session.
  // On n'emploie pas l'action_link Supabase, dont le flux PKCE exige un code_verifier absent ici.
  const token = sealSupportLink({
    tokenHash: data.properties.hashed_token,
    targetUserId: targetUser.id,
    adminId: user.id,
    adminEmail: user.email ?? '',
    expiresAt: Date.now() + SUPPORT_LINK_TTL_MS,
  });

  await logAdminAction({
    adminEmail: user.email ?? '',
    eventType: 'admin_impersonation_link_created',
    label: `Lien d'impersonation généré pour ${normalizedEmail}`,
    metadata: { targetEmail: normalizedEmail, targetUserId: targetUser.id, ip },
  });

  return NextResponse.json({ link: `${request.nextUrl.origin}/auth/support?t=${token}` });
}
