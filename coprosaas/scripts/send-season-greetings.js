/* eslint-disable @typescript-eslint/no-require-imports */
// ============================================================
// Script d'envoi : vœux de fin d'année 2026
//
// Usage :
//   node scripts/send-season-greetings.js --audience=subscribers --dry-run
//   node scripts/send-season-greetings.js --audience=subscribers --test=adresse@exemple.com
//   node scripts/send-season-greetings.js --audience=subscribers --send
//
// Audiences :
//   subscribers     : syndics ayant au moins une copropriété en plan 'actif' ou 'essai'
//                     (cohérent avec isSubscribed() côté application)
//   non-subscribers : tous les autres profils
//
// Sont exclus : désinscrits marketing, bounces définitifs, comptes suspendus,
// et destinataires ayant déjà reçu cet envoi (événement user_events).
// ============================================================

const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const envPath = path.join(process.cwd(), '.env.local');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    if (!line || line.trim().startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 0) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    process.env[k] = v;
  }
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://www.mon-syndic-benevole.fr';
const FROM = `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'contact@mon-syndic-benevole.fr'}>`;
const UNSUBSCRIBE_SECRET = process.env.UNSUBSCRIBE_SECRET || '';

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !RESEND_API_KEY) {
  console.error('[ERREUR] Variables d\'environnement manquantes (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY).');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const COLOR = { text: '#111827', muted: '#6b7280', border: '#e5e7eb', bg: '#f4f6f8', white: '#ffffff', blue: '#1d4ed8' };

const CAMPAIGNS = {
  subscribers: {
    templateKey: 'season_greetings_2026_subscribers',
    eventType: 'season_greetings_2026_subscribers_sent',
    subject: 'Meilleurs vœux pour cette fin d\'année',
    preheader: 'L\'équipe Mon Syndic Bénévole vous adresse ses meilleurs vœux.',
    paragraphs: [
      'Madame, Monsieur,',
      'À l\'approche des fêtes de fin d\'année, l\'équipe Mon Syndic Bénévole tient à vous adresser ses meilleurs vœux.',
      'Nous vous remercions sincèrement de la confiance que vous nous avez accordée tout au long de l\'année. Nous sommes heureux de vous accompagner dans la gestion de votre copropriété et nous nous engageons à continuer de vous proposer un outil simple, fiable et adapté à vos besoins.',
      'Nous vous souhaitons de très belles fêtes de fin d\'année, ainsi qu\'une excellente année à venir.',
    ],
    signature: 'Cordialement,',
  },
  'non-subscribers': {
    templateKey: 'season_greetings_2026_non_subscribers',
    eventType: 'season_greetings_2026_non_subscribers_sent',
    subject: 'Meilleurs vœux pour cette fin d\'année',
    preheader: 'L\'équipe Mon Syndic Bénévole vous adresse ses meilleurs vœux.',
    paragraphs: [
      'Madame, Monsieur,',
      'À l\'approche des fêtes de fin d\'année, l\'équipe Mon Syndic Bénévole tient à vous adresser ses meilleurs vœux.',
      'Nous vous remercions de l\'intérêt que vous avez porté à notre plateforme. Notre objectif reste de simplifier la gestion de la copropriété pour les syndics bénévoles. Nous restons à votre disposition si vous souhaitez en savoir plus ou nous faire part de vos remarques.',
      'Nous vous souhaitons de très belles fêtes de fin d\'année, ainsi qu\'une excellente année à venir.',
    ],
    signature: 'Cordialement,',
  },
};

const h = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function buildUnsubscribeUrl(userId) {
  if (!UNSUBSCRIBE_SECRET || !userId) return `${SITE_URL}/unsubscribe`;
  const token = crypto.createHmac('sha256', UNSUBSCRIBE_SECRET).update(userId).digest('base64url');
  return `${SITE_URL}/api/unsubscribe?uid=${encodeURIComponent(userId)}&token=${encodeURIComponent(token)}`;
}

function buildHtml(campaign, unsubscribeUrl) {
  const body = campaign.paragraphs
    .map((p) => `<p style="margin:0 0 16px;font-size:14px;color:${COLOR.text};line-height:1.7">${h(p)}</p>`)
    .join('\n');

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>Mon Syndic Bénévole</title>
</head>
<body style="margin:0;padding:0;background:${COLOR.bg};font-family:-apple-system,BlinkMacSystemFont,Arial,Helvetica,sans-serif;-webkit-font-smoothing:antialiased">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;color:${COLOR.bg}">${h(campaign.preheader)}</div>
  <table width="100%" cellpadding="0" cellspacing="0" style="background:${COLOR.bg};padding:32px 16px">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:580px">
          <tr>
            <td style="background:${COLOR.white};border-radius:10px;border-top:3px solid ${COLOR.blue};box-shadow:0 1px 4px rgba(0,0,0,0.07);overflow:hidden">
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="padding:22px 32px 18px;border-bottom:1px solid ${COLOR.border}">
                    <span style="font-size:14px;font-weight:700;color:${COLOR.text};letter-spacing:-0.2px">Mon Syndic Bénévole</span>
                  </td>
                </tr>
                <tr>
                  <td style="padding:28px 32px 32px">
                    <h1 style="margin:0 0 20px;font-size:20px;font-weight:700;color:${COLOR.text}">${h(campaign.subject)}</h1>
                    ${body}
                    <p style="margin:24px 0 0;font-size:14px;color:${COLOR.text};line-height:1.6">
                      ${h(campaign.signature)}<br>
                      <strong>L'équipe Mon Syndic Bénévole</strong>
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 0 4px" align="center">
              <p style="margin:0;font-size:12px;color:${COLOR.muted};line-height:1.6">
                Mon Syndic Bénévole · <a href="${SITE_URL}" style="color:${COLOR.muted};text-decoration:underline">mon-syndic-benevole.fr</a>
              </p>
              <p style="margin:8px 0 0;font-size:11px;color:${COLOR.muted};line-height:1.6">
                <a href="${unsubscribeUrl}" style="color:${COLOR.muted};text-decoration:underline">Se désabonner de ces e-mails</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function sendResendEmail(to, subject, html, unsubscribeUrl) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({
      from: FROM,
      to,
      subject,
      html,
      headers: {
        'List-Unsubscribe': `<${unsubscribeUrl}>`,
      },
    });
    const req = https.request(
      {
        hostname: 'api.resend.com',
        path: '/emails',
        method: 'POST',
        headers: {
          Authorization: `Bearer ${RESEND_API_KEY}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            if (res.statusCode >= 200 && res.statusCode < 300) resolve(parsed);
            else reject(new Error(parsed.message || `Erreur HTTP ${res.statusCode}`));
          } catch {
            reject(new Error(`Réponse Resend invalide : ${data}`));
          }
        });
      },
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const args = process.argv.slice(2);
  const audience = (args.find((a) => a.startsWith('--audience=')) || '').split('=')[1];
  const testArg = args.find((a) => a.startsWith('--test='));
  const isSend = args.includes('--send');
  const isDryRun = args.includes('--dry-run') || (!testArg && !isSend);

  const campaign = CAMPAIGNS[audience];
  if (!campaign) {
    console.error(`[ERREUR] --audience requis parmi : ${Object.keys(CAMPAIGNS).join(', ')}`);
    process.exit(1);
  }

  if (testArg) {
    const to = testArg.split('=')[1].trim().toLowerCase();
    const unsubUrl = buildUnsubscribeUrl('test-user-id');
    const res = await sendResendEmail(to, campaign.subject, buildHtml(campaign, unsubUrl), unsubUrl);
    console.log(`[TEST] E-mail envoyé à ${to} (ID: ${res.id})`);
    return;
  }

  const [{ data: profiles, error: pErr }, { data: copros, error: cErr }, { data: events, error: eErr }] =
    await Promise.all([
      supabase.from('profiles').select('id, email, unsubscribe_marketing, email_bounced_hard, suspended_at'),
      supabase.from('coproprietes').select('syndic_id, plan'),
      supabase.from('user_events').select('user_email').eq('event_type', campaign.eventType),
    ]);

  if (pErr || cErr || eErr) {
    console.error('[ERREUR] Chargement des données :', (pErr || cErr || eErr).message);
    process.exit(1);
  }

  const subscriberIds = new Set(
    (copros || []).filter((c) => c.plan === 'actif' || c.plan === 'essai').map((c) => c.syndic_id).filter(Boolean),
  );
  const alreadySent = new Set((events || []).map((e) => (e.user_email || '').trim().toLowerCase()).filter(Boolean));

  let excluded = { unsub: 0, bounced: 0, suspended: 0, already: 0 };
  const eligible = (profiles || []).filter((p) => {
    if (!p.email || subscriberIds.has(p.id) !== (audience === 'subscribers')) return false;
    if (p.unsubscribe_marketing) { excluded.unsub++; return false; }
    if (p.email_bounced_hard) { excluded.bounced++; return false; }
    if (p.suspended_at) { excluded.suspended++; return false; }
    if (alreadySent.has(p.email.trim().toLowerCase())) { excluded.already++; return false; }
    return true;
  });

  console.log(`Audience "${audience}" (${subscriberIds.size} syndic(s) abonné(s) actif/essai au total)`);
  console.log(`Exclus : ${excluded.unsub} désinscrit(s), ${excluded.bounced} bounce(s), ${excluded.suspended} suspendu(s), ${excluded.already} déjà envoyé(s)`);
  console.log(`Destinataires éligibles : ${eligible.length}`);

  if (isDryRun) {
    eligible.forEach((p, i) => console.log(`  ${i + 1}. ${p.email}`));
    console.log('\n[DRY-RUN] Aucun e-mail envoyé.');
    return;
  }

  let ok = 0;
  let ko = 0;
  for (let i = 0; i < eligible.length; i++) {
    const p = eligible[i];
    const email = p.email.trim().toLowerCase();
    const unsubUrl = buildUnsubscribeUrl(p.id);
    process.stdout.write(`[${i + 1}/${eligible.length}] ${email}... `);
    try {
      const res = await sendResendEmail(email, campaign.subject, buildHtml(campaign, unsubUrl), unsubUrl);
      await supabase.from('email_deliveries').insert({
        provider_message_id: res.id,
        template_key: campaign.templateKey,
        status: 'sent',
        recipient_email: email,
        recipient_user_id: p.id,
        subject: campaign.subject,
        legal_event_type: 'commercial_marketing',
        payload: { trigger: 'batch_campaign' },
        sent_at: new Date().toISOString(),
      });
      await supabase.from('user_events').insert({
        user_id: p.id,
        user_email: email,
        event_type: campaign.eventType,
        label: 'E-mail de vœux de fin d\'année envoyé',
      });
      console.log(`OK (${res.id})`);
      ok++;
    } catch (e) {
      console.log(`ÉCHEC (${e.message})`);
      await supabase.from('email_deliveries').insert({
        template_key: campaign.templateKey,
        status: 'failed',
        recipient_email: email,
        recipient_user_id: p.id,
        subject: campaign.subject,
        legal_event_type: 'commercial_marketing',
        last_error: e.message,
      });
      ko++;
    }
    await sleep(200);
  }

  console.log(`\nRésultat : ${ok} succès, ${ko} échec(s).`);
})();
