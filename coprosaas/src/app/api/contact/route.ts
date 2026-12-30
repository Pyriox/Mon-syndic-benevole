import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';
import { rateLimit, getClientIp } from '@/lib/rate-limit';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { trackResendSendResult } from '@/lib/email-delivery';
import { wrapEmail, infoTable, infoRow, COLOR } from '@/lib/emails/base';
import { asTrimmedString, isUuid, readJsonObject } from '@/lib/api-body';

const resend = new Resend(process.env.RESEND_API_KEY);
const FROM = `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'contact@mon-syndic-benevole.fr'}>`;
const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL ?? 'contact@mon-syndic-benevole.fr';
const COPRO_TECHNICAL_TOPICS = new Set([
  'probleme de connexion',
  'invitation ou e-mail non recu',
  'document ou avis inaccessible',
  'bug sur mon espace',
  'autre probleme technique',
]);

export async function POST(req: NextRequest) {
  // Validation basique de la source (Content-Type JSON)
  const contentType = req.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    return NextResponse.json({ message: 'Bad request' }, { status: 400 });
  }

  // Rate limiting : 5 messages par IP par minute
  const ip = getClientIp(req);
  if (!await rateLimit(`contact:${ip}`, 5, 60_000)) {
    return NextResponse.json({ message: 'Trop de tentatives. Réessayez dans une minute.' }, { status: 429 });
  }

  // Réservé aux comptes connectés : la réponse part à l'adresse du compte, jamais à une adresse saisie.
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) {
    return NextResponse.json({ message: 'Votre session a expiré. Reconnectez-vous pour contacter le support.' }, { status: 401 });
  }
  const email = user.email.trim().toLowerCase();

  const body = await readJsonObject(req);
  if (!body) {
    return NextResponse.json({ message: 'Invalid JSON' }, { status: 400 });
  }

  const name = asTrimmedString(body.name);
  const subject = asTrimmedString(body.subject);
  const message = asTrimmedString(body.message);
  const supportTopic = asTrimmedString(body.supportTopic);

  // Validation des champs obligatoires
  if (!name || !subject || !message) {
    return NextResponse.json({ message: 'Champs manquants' }, { status: 422 });
  }

  // Limitation de longueur pour éviter les abus
  if (name.length > 200 || subject.length > 500 || message.length > 5000) {
    return NextResponse.json({ message: 'Contenu trop long' }, { status: 422 });
  }

  const normalizedSupportRole = normalizeSupportRole(asTrimmedString(body.supportRole));
  const normalizedSupportTopic = normalizeSupportTopic(supportTopic);
  const requestedCoproId = isUuid(body.coproprieteId) ? body.coproprieteId : null;

  let effectiveSupportRole = normalizedSupportRole;
  let coproprieteId: string | null = null;
  try {
    const admin = createAdminClient();
    const [{ data: syndicRows }, { data: memberRows }] = await Promise.all([
      admin.from('coproprietes').select('id').eq('syndic_id', user.id),
      admin.from('coproprietaires').select('copropriete_id').eq('user_id', user.id),
    ]);
    const syndicOf = new Set((syndicRows ?? []).map((row) => row.id as string));
    const memberOf = new Set((memberRows ?? []).map((row) => row.copropriete_id as string));

    if (requestedCoproId && (syndicOf.has(requestedCoproId) || memberOf.has(requestedCoproId))) {
      // Le rôle est celui tenu dans la copropriété affichée au moment de la demande.
      coproprieteId = requestedCoproId;
      effectiveSupportRole = syndicOf.has(requestedCoproId) ? 'syndic' : 'coproprietaire';
    } else if (syndicOf.size > 0) {
      effectiveSupportRole = normalizedSupportRole === 'coproprietaire' && memberOf.size > 0 ? 'coproprietaire' : 'syndic';
    } else if (memberOf.size > 0) {
      effectiveSupportRole = 'coproprietaire';
    }
  } catch (roleErr) {
    console.warn('[contact] role detection error:', roleErr);
  }

  if (effectiveSupportRole === 'coproprietaire' && !COPRO_TECHNICAL_TOPICS.has(normalizedSupportTopic)) {
    return NextResponse.json({
      message: 'Le support copropriétaire traite uniquement les problèmes techniques. Pour toute question sur votre solde, vos charges ou vos appels de fonds, contactez votre syndic.',
    }, { status: 422 });
  }

  const supportContextLabel = effectiveSupportRole === 'coproprietaire'
    ? 'Copropriétaire · support technique'
    : 'Syndic / contact général';

  const html = wrapEmail(`
<h1 style="margin:0 0 6px;font-size:20px;font-weight:700;color:${COLOR.text}">Nouveau message de contact</h1>
<p style="margin:0 0 20px;font-size:13px;color:${COLOR.muted}">${escapeHtml(subject)}</p>

${infoTable(
  infoRow('Nom', escapeHtml(name)) +
  infoRow('E-mail', `<a href="mailto:${escapeHtml(email)}" style="color:${COLOR.blue};text-decoration:none">${escapeHtml(email)}</a>`) +
  infoRow('Sujet', escapeHtml(subject)) +
  infoRow('Contexte', escapeHtml(supportContextLabel))
)}

<p style="margin:0 0 10px;font-size:13px;font-weight:700;color:${COLOR.text}">Message</p>
<div style="background:#f9fafb;border:1px solid ${COLOR.border};border-radius:8px;padding:16px;font-size:14px;color:#374151;line-height:1.7">${escapeHtml(message).replace(/\n/g, '<br>')}</div>

<p style="margin:20px 0 0;font-size:12px;color:${COLOR.muted};line-height:1.6">
  Ce message a été envoyé depuis la page Aide &amp; Contact de Mon Syndic Bénévole.
</p>`, COLOR.blue, `Nouveau message de contact — ${escapeHtml(subject)}`);

  const subjectLine = `Contact — ${subject} — Mon Syndic Bénévole`;
  let emailWarning = false;

  try {
    const result = await resend.emails.send({
      from: FROM,
      to: [SUPPORT_EMAIL],
      replyTo: email,
      subject: subjectLine,
      html,
    });

    const tracked = await trackResendSendResult(result, {
      templateKey: 'contact_notification',
      recipientEmail: SUPPORT_EMAIL,
      subject: subjectLine,
      legalEventType: 'contact_notification',
      legalReference: email,
      payload: {
        fromEmail: email,
        fromName: name,
        userId: user.id,
      },
    });

    emailWarning = !tracked.ok;
    if (emailWarning) {
      console.error('[contact] Resend error:', tracked.errorMessage);
    }
  } catch (emailErr) {
    emailWarning = true;
    console.error('[contact] unexpected email error:', emailErr);
  }

  // ── Persister le ticket en base (best-effort, non bloquant) ──
  let ticketId: string | null = null;
  try {
    const admin = createAdminClient();

    const { data: ticket } = await admin
      .from('support_tickets')
      .insert({
        user_id:    user.id,
        user_email: email,
        user_name:  name,
        subject,
        status:     'ouvert',
        requester_role: effectiveSupportRole,
        topic:      supportTopic.slice(0, 120) || null,
        copropriete_id: coproprieteId,
      })
      .select('id')
      .single();

    if (ticket?.id) {
      ticketId = ticket.id;
      const { error: messageError } = await admin.from('support_messages').insert({
        ticket_id:   ticket.id,
        author:      'client',
        content:     message,
        client_read: true,
      });
      if (messageError) console.error('[contact] message insert error:', messageError);
      await Promise.resolve(
        admin.from('user_events').insert({
          user_email: email,
          event_type: 'ticket_created',
          label:      `Ticket ouvert — ${subject}`,
        }),
      ).catch((e: Error) => console.warn('[contact] logUserEvent error:', e?.message));
    }
  } catch (dbErr) {
    console.error('[contact] DB persist error:', dbErr);
  }

  if (!ticketId && emailWarning) {
    return NextResponse.json({ message: 'Erreur lors de l’envoi au support.' }, { status: 500 });
  }

  return NextResponse.json({ message: 'Envoyé', ticketId, emailWarning });
}

/** Échappe les caractères HTML pour éviter les injections dans le corps du mail */
function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeSupportRole(value: string | undefined): 'syndic' | 'coproprietaire' | null {
  const normalized = normalizeSupportTopic(value);
  if (normalized === 'syndic') return 'syndic';
  if (normalized === 'coproprietaire') return 'coproprietaire';
  return null;
}

function normalizeSupportTopic(value: string | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}
