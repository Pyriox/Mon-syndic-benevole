// ============================================================
// API Invitations
// POST  /api/invitations            → crée une invitation et l'envoie par e-mail
// GET   /api/invitations?token=xxx  → valide un token
// PATCH /api/invitations            → lie le compte connecté aux fiches copropriétaire
//
// Le lien et le jeton ne sont jamais renvoyés au syndic : seul le destinataire de
// l'e-mail doit pouvoir créer un compte à cette adresse.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { createAdminClient } from '@/lib/supabase/admin';
import { Resend } from 'resend';
import { buildInvitationEmail, buildInvitationEmailSubject } from '@/lib/emails/invitation';
import { getClientIp, rateLimit } from '@/lib/rate-limit';
import { trackResendSendResult } from '@/lib/email-delivery';
import { getCanonicalSiteUrl } from '@/lib/site-url';
import { checkInvitation, findFichesByEmail, linkFiches } from '@/lib/invitations-server';

const resend = new Resend(process.env.RESEND_API_KEY);
const FROM = `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'noreply@mon-syndic-benevole.fr'}>`;
const SEND_FAILED = "L'e-mail n'a pas pu être envoyé. Vérifiez l'adresse puis réessayez.";

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function makeSupabase(cookieStore: Awaited<ReturnType<typeof cookies>>) {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll(); },
        setAll() {},
      },
    }
  );
}

// ---- POST : créer (ou renvoyer) une invitation ------------------
export async function POST(request: NextRequest) {
  const cookieStore = await cookies();
  const supabase = makeSupabase(cookieStore);

  // Seul un utilisateur connecté (syndic) peut créer une invitation
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 401 });
  }

  // Rate limiting volontairement permissif pour l'onboarding :
  // un nouveau syndic peut inviter 10 à 15 copropriétaires en quelques minutes.
  if (!await rateLimit(`invite-create:${user.id}`, 20, 600_000)) {
    return NextResponse.json({ error: "Trop d'invitations envoyées. Réessayez dans 10 minutes." }, { status: 429 });
  }

  const body = await request.json().catch(() => null) as { coproprietaire_id?: string } | null;
  const coproprietaireId = body?.coproprietaire_id;
  if (!coproprietaireId) {
    return NextResponse.json({ error: 'Copropriétaire requis' }, { status: 400 });
  }

  // L'e-mail et la copropriété viennent toujours de la fiche
  const { data: fiche } = await supabase
    .from('coproprietaires')
    .select('email, copropriete_id, lot_id')
    .eq('id', coproprietaireId)
    .maybeSingle();
  if (!fiche) {
    return NextResponse.json({ error: 'Copropriétaire introuvable' }, { status: 404 });
  }

  const copropriete_id = fiche.copropriete_id as string;
  const normalizedEmail = String(fiche.email ?? '').trim().toLowerCase();
  if (!isValidEmail(normalizedEmail)) {
    return NextResponse.json({ error: 'Adresse email invalide' }, { status: 400 });
  }

  // Vérifier que la copropriété appartient bien au syndic connecté
  const { data: copro } = await supabase
    .from('coproprietes')
    .select('id, nom')
    .eq('id', copropriete_id)
    .eq('syndic_id', user.id)
    .maybeSingle();

  if (!copro) {
    return NextResponse.json({ error: 'Copropriété introuvable ou accès refusé' }, { status: 403 });
  }

  const admin = createAdminClient();
  const fiches = await findFichesByEmail(admin, copropriete_id, normalizedEmail);
  if (fiches.length > 0 && fiches.every((f) => f.user_id)) {
    return NextResponse.json({ error: 'Ce copropriétaire a déjà un compte.' }, { status: 409 });
  }

  // Le lot doit appartenir à cette copropriété
  let lotId = (fiche.lot_id as string | null) ?? null;
  if (lotId) {
    const { data: lot } = await supabase
      .from('lots')
      .select('id')
      .eq('id', lotId)
      .eq('copropriete_id', copropriete_id)
      .maybeSingle();
    if (!lot) lotId = null;
  }

  // Un renvoi crée un nouveau jeton (7 jours) et annule les précédents
  let token: string;
  const { data: created, error: insertError } = await admin
    .from('invitations')
    .insert({ email: normalizedEmail, copropriete_id, lot_id: lotId, created_by: user.id })
    .select('token')
    .single();

  if (created) {
    token = created.token;
    const { error: revokeError } = await admin
      .from('invitations')
      .update({ statut: 'annulee' })
      .eq('email', normalizedEmail)
      .eq('copropriete_id', copropriete_id)
      .eq('statut', 'en_attente')
      .neq('token', token);
    if (revokeError) console.error('[invitations] Anciennes invitations non annulées:', revokeError.message);
  } else {
    // Contrainte d'unicité : on réactive l'invitation existante
    const { data: existing } = insertError?.code === '23505'
      ? await admin
          .from('invitations')
          .update({ statut: 'en_attente', expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString() })
          .eq('email', normalizedEmail)
          .eq('copropriete_id', copropriete_id)
          .select('token')
      : { data: null };
    if (!existing?.length) {
      console.error('[invitations] DB error:', insertError?.message);
      return NextResponse.json({ error: "Erreur lors de la création de l'invitation." }, { status: 500 });
    }
    token = existing[0].token;
  }

  // Récupérer le prénom du syndic pour personnaliser l'email
  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name, prenom')
    .eq('id', user.id)
    .single();
  const syndicPrenom = profile?.prenom?.trim() || (profile?.full_name ?? '').split(' ')[0] || 'Le syndic';

  // Construire le lien d'invitation (utiliser la variable d'environnement plutôt que l'en-tête Origin)
  const link = `${getCanonicalSiteUrl()}/register?token=${token}`;
  const subject = buildInvitationEmailSubject(copro.nom);

  let sent = false;
  try {
    const result = await resend.emails.send({
      from: FROM,
      to: [normalizedEmail],
      subject,
      html: buildInvitationEmail({ coproprieteNom: copro.nom, syndicPrenom, inviteLink: link }),
    });

    // Le syndic peut lire ce suivi : il ne doit jamais contenir le jeton.
    const tracked = await trackResendSendResult(result, {
      templateKey: 'invitation',
      recipientEmail: normalizedEmail,
      coproprieteId: copropriete_id,
      subject,
      legalEventType: 'copro_invitation',
      legalReference: coproprietaireId,
      payload: { lotId, invitedBy: user.id },
    });
    sent = tracked.ok;
    if (!tracked.ok) console.error('[invitations] Resend error:', tracked.errorMessage);
  } catch (err) {
    console.error('[invitations] Envoi impossible:', err instanceof Error ? err.message : err);
  }

  return NextResponse.json(
    sent
      ? { copropriete: copro.nom, emailSent: true }
      : { copropriete: copro.nom, emailSent: false, emailWarning: SEND_FAILED },
  );
}

// ---- GET : valider un token ----------------------------------
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token');
  if (!token) {
    return NextResponse.json({ error: 'Token manquant' }, { status: 400 });
  }

  const ip = getClientIp(request);
  if (!await rateLimit(`invite-lookup:${ip}`, 60, 600_000)) {
    return NextResponse.json({ error: 'Trop de tentatives. Réessayez dans quelques minutes.' }, { status: 429 });
  }

  // Utilise l'admin client : le visiteur n'est pas connecté, les RLS bloquent les jointures
  const admin = createAdminClient();

  const check = await checkInvitation(admin, token);
  if (!check.ok) {
    return NextResponse.json({ error: check.error }, { status: check.status });
  }

  // Nom de la copropriété
  const { data: copro } = await admin
    .from('coproprietes')
    .select('nom')
    .eq('id', check.invitation.copropriete_id)
    .single();

  // Pré-remplir prénom/nom depuis la fiche copropriétaire (non encore liée)
  const fiche = check.fiches.find((f) => !f.user_id);

  return NextResponse.json({
    email: check.invitation.email,
    copropriete: copro?.nom ?? '',
    prenom: fiche?.prenom ?? null,
    nom: fiche?.nom ?? null,
  });
}

// ---- PATCH : lier le compte connecté à la fiche copropriétaire ----
// Appelé après connexion côté client. { token } → met à jour coproprietaires.user_id
export async function PATCH(request: NextRequest) {
  const body = await request.json().catch(() => null) as { token?: string } | null;
  const token = body?.token;
  if (!token) {
    return NextResponse.json({ error: 'token requis' }, { status: 400 });
  }

  // L'identité vient de la session, jamais du corps de la requête
  const supabase = makeSupabase(await cookies());
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 401 });
  }

  const admin = createAdminClient();
  const check = await checkInvitation(admin, token);
  if (!check.invitation) {
    return NextResponse.json({ error: 'Invitation introuvable' }, { status: 404 });
  }
  const { invitation } = check;

  if (user.email?.toLowerCase() !== invitation.email.toLowerCase()) {
    return NextResponse.json({ error: 'Association non autorisée' }, { status: 403 });
  }

  if (!check.ok) {
    // Déjà traitée (double appel) — on renvoie OK silencieusement
    if (invitation.statut === 'acceptee') return NextResponse.json({ success: true, linked: false });
    return NextResponse.json({ error: check.error }, { status: check.status });
  }

  try {
    const linked = await linkFiches(admin, invitation, user.id);
    if (linked === 0 && !check.fiches.some((f) => f.user_id === user.id)) {
      return NextResponse.json({ error: 'Cette fiche est déjà rattachée à un autre compte. Contactez votre syndic.' }, { status: 409 });
    }
    const { error } = await admin.from('invitations').update({ statut: 'acceptee' }).eq('token', token);
    if (error) throw new Error(error.message);
    return NextResponse.json({ success: true, linked: linked > 0 });
  } catch (err) {
    console.error('[invitations] Rattachement impossible:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Le rattachement a échoué. Réessayez dans quelques instants.' }, { status: 500 });
  }
}
