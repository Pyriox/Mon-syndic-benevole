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

  // Valider le token
  const { data: invitation, error: invErr } = await admin
    .from('invitations')
    .select('email, copropriete_id, lot_id, statut, expires_at')
    .eq('token', token)
    .single();

  if (invErr || !invitation) {
    return NextResponse.json({ error: "Lien d'invitation introuvable ou invalide" }, { status: 404 });
  }
  if (invitation.statut === 'acceptee') {
    return NextResponse.json({ error: 'Ce lien a déjà été utilisé' }, { status: 410 });
  }
  if (new Date(invitation.expires_at) < new Date()) {
    return NextResponse.json({ error: 'Ce lien est invalide ou a expiré.' }, { status: 410 });
  }

  // Réserver l'invitation de façon atomique : deux requêtes simultanées ne peuvent pas la consommer toutes les deux
  const { data: claimed } = await admin
    .from('invitations')
    .update({ statut: 'acceptee' })
    .eq('token', token)
    .neq('statut', 'acceptee')
    .select('token');
  if (!claimed?.length) {
    return NextResponse.json({ error: 'Ce lien a déjà été utilisé' }, { status: 410 });
  }
  const releaseInvitation = () => admin.from('invitations').update({ statut: invitation.statut }).eq('token', token);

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

  // Lier le compte à la fiche copropriétaire existante
  const { data: fiche } = await admin
    .from('coproprietaires')
    .select('id')
    .eq('email', invitation.email)
    .eq('copropriete_id', invitation.copropriete_id)
    .is('user_id', null)
    .maybeSingle();

  if (fiche) {
    await admin.from('coproprietaires').update({ user_id: userId }).eq('id', fiche.id);
  } else {
    // Aucune fiche manuelle — créer automatiquement
    const prenomVal = prenom?.trim() || fullName.split(' ')[0] || '';
    const nomVal = nom?.trim() || fullName.split(' ').slice(1).join(' ') || prenomVal;
    await admin.from('coproprietaires').insert({
      copropriete_id: invitation.copropriete_id,
      lot_id: invitation.lot_id ?? null,
      email: invitation.email,
      prenom: prenomVal,
      nom: nomVal,
      user_id: userId,
      solde: 0,
    });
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
