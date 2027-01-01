// ============================================================
// POST /api/invitations/register
// Crée un compte copropriétaire depuis un lien d'invitation
// sans envoyer d'email de confirmation (email déjà vérifié
// par le fait même d'avoir cliqué sur l'invitation).
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getClientIp, rateLimit } from '@/lib/rate-limit';
import { getPasswordPolicyError } from '@/lib/password-policy';
import { checkInvitation, linkFiches } from '@/lib/invitations-server';

export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  if (!await rateLimit(`invite-register:${ip}`, 10, 600_000)) {
    return NextResponse.json({ error: 'Trop de tentatives. Réessayez dans 10 minutes.' }, { status: 429 });
  }

  const body = await request.json().catch(() => null) as {
    token?: string;
    password?: string;
    prenom?: string;
    nom?: string;
  } | null;
  if (!body) {
    return NextResponse.json({ error: 'Requête invalide' }, { status: 400 });
  }

  const { token, password, prenom, nom } = body;

  if (typeof token !== 'string' || typeof password !== 'string' || !token || !password) {
    return NextResponse.json({ error: 'token et password requis' }, { status: 400 });
  }
  const passwordError = getPasswordPolicyError(password);
  if (passwordError) {
    return NextResponse.json({ error: passwordError }, { status: 400 });
  }

  const admin = createAdminClient();

  // Valider le token (en attente, non expiré, fiche toujours à cette adresse)
  const check = await checkInvitation(admin, token);
  if (!check.ok) {
    return NextResponse.json({ error: check.error }, { status: check.status });
  }
  const { invitation, fiches } = check;
  if (fiches.every((fiche) => fiche.user_id)) {
    return NextResponse.json({
      error: 'Cette fiche est déjà rattachée à un compte. Connectez-vous pour accéder à la copropriété.',
      requiresLogin: true,
      email: invitation.email,
    }, { status: 409 });
  }

  // Réserver l'invitation de façon atomique : deux requêtes simultanées ne peuvent pas la consommer toutes les deux
  const { data: claimed } = await admin
    .from('invitations')
    .update({ statut: 'acceptee' })
    .eq('token', token)
    .eq('statut', 'en_attente')
    .select('token');
  if (!claimed?.length) {
    return NextResponse.json({ error: 'Ce lien a déjà été utilisé' }, { status: 410 });
  }
  const releaseInvitation = () => admin.from('invitations').update({ statut: 'en_attente' }).eq('token', token);

  const fullName = `${prenom ?? ''} ${nom ?? ''}`.trim();

  // Créer le compte avec email déjà confirmé (pas d'email Supabase envoyé)
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: invitation.email,
    password,
    email_confirm: true,
    user_metadata: {
      full_name: fullName,
      prenom: prenom ?? '',
      nom: nom ?? '',
      role: 'copropriétaire',
    },
  });

  if (createError) {
    await releaseInvitation();
    // Email déjà utilisé ou autre erreur
    if (createError.message.toLowerCase().includes('already')) {
      return NextResponse.json({
        error: 'Cette adresse email possède déjà un compte. Connectez-vous pour rejoindre la copropriété.',
        requiresLogin: true,
        email: invitation.email,
      }, { status: 409 });
    }

    console.error('[invitations/register] createUser error:', createError.message);
    return NextResponse.json({ error: 'Impossible de créer le compte. Vérifiez le mot de passe et réessayez.' }, { status: 400 });
  }

  const userId = created.user.id;

  // Lier le compte à la fiche copropriétaire existante ; sans rattachement, le compte est annulé
  let linked = 0;
  try {
    linked = await linkFiches(admin, invitation, userId);
  } catch (err) {
    console.error('[invitations/register] Rattachement impossible:', err instanceof Error ? err.message : err);
  }
  if (linked === 0) {
    await admin.auth.admin.deleteUser(userId);
    await releaseInvitation();
    return NextResponse.json({ error: 'Le rattachement à la copropriété a échoué. Réessayez dans quelques instants.' }, { status: 500 });
  }

  await Promise.all([
    admin.from('user_events').insert({
      user_id: userId,
      user_email: invitation.email.toLowerCase(),
      event_type: 'user_registered',
      label: 'Inscription via invitation',
      severity: 'info',
      metadata: {
        source: 'invitation',
        copropriete_id: invitation.copropriete_id,
      },
    }),
    admin.from('user_events').insert({
      user_id: userId,
      user_email: invitation.email.toLowerCase(),
      event_type: 'invitation_accepted',
      label: 'Invitation acceptée',
      severity: 'info',
      copropriete_id: invitation.copropriete_id,
      metadata: { copropriete_id: invitation.copropriete_id },
    }),
  ]).catch(() => undefined);

  return NextResponse.json({ email: invitation.email });
}
