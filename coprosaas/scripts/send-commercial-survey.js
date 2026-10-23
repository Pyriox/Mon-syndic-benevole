/* eslint-disable @typescript-eslint/no-require-imports */
// ============================================================
// Script d'envoi commercial : Sondage d'avis aux membres inscrits sans abonnement actif
//
// Usage :
//   1. Mode simulation (par défaut ou --dry-run) :
//      node scripts/send-commercial-survey.js --dry-run
//      -> Liste les membres éligibles sans envoyer d'e-mail.
//
//   2. Mode test (envoi à une adresse spécifique) :
//      node scripts/send-commercial-survey.js --test=tpn.fabien@gmail.com
//      -> Envoie un seul e-mail de test à l'adresse indiquée.
//
//   3. Mode envoi réel (envoi à l'ensemble des membres éligibles) :
//      node scripts/send-commercial-survey.js --send
//      -> Envoie l'e-mail commercial à tous les membres sans abonnement actif,
//         enregistre l'envoi dans email_deliveries et loggue un événement dans user_events.
// ============================================================

const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

// ── Chargement des variables d'environnement (.env.local) ────────────────────
const envPath = path.join(process.cwd(), '.env.local');
if (fs.existsSync(envPath)) {
  const envRaw = fs.readFileSync(envPath, 'utf8');
  for (const line of envRaw.split(/\r?\n/)) {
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
const CONTACT_EMAIL = 'contact@mon-syndic-benevole.fr';
const UNSUBSCRIBE_SECRET = process.env.UNSUBSCRIBE_SECRET || '';

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !RESEND_API_KEY) {
  console.error('[ERREUR] Variables d\'environnement manquantes (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY).');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

// ── Helpers ──────────────────────────────────────────────────────────────────
const h = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function buildUnsubscribeUrl(userId) {
  if (!UNSUBSCRIBE_SECRET || !userId) {
    return `${SITE_URL}/unsubscribe`;
  }
  const token = crypto.createHmac('sha256', UNSUBSCRIBE_SECRET).update(userId).digest('base64url');
  return `${SITE_URL}/api/unsubscribe?uid=${encodeURIComponent(userId)}&token=${encodeURIComponent(token)}`;
}

function wrapEmail(content, preheader, unsubscribeUrl) {
  const COLOR = {
    blue: '#1d4ed8',
    text: '#111827',
    muted: '#6b7280',
    border: '#e5e7eb',
    bg: '#f4f6f8',
    white: '#ffffff',
  };

  const preheaderHtml = preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;color:${COLOR.bg}">
  ${h(preheader)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;
</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>Mon Syndic Bénévole</title>
</head>
<body style="margin:0;padding:0;background:${COLOR.bg};font-family:-apple-system,BlinkMacSystemFont,Arial,Helvetica,sans-serif;-webkit-font-smoothing:antialiased">
${preheaderHtml}
  <table width="100%" cellpadding="0" cellspacing="0" style="background:${COLOR.bg};padding:32px 16px">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:580px">
          <tr>
            <td style="background:${COLOR.white};border-radius:10px;border-top:3px solid ${COLOR.blue};box-shadow:0 1px 4px rgba(0,0,0,0.07);overflow:hidden">
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="padding:22px 32px 18px;border-bottom:1px solid ${COLOR.border}">
                    <span style="font-size:14px;font-weight:700;color:${COLOR.text};letter-spacing:-0.2px">
                      Mon Syndic Bénévole
                    </span>
                  </td>
                </tr>
              </table>
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="padding:28px 32px 32px">
                    ${content}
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
              ${
                unsubscribeUrl
                  ? `<p style="margin:8px 0 0;font-size:11px;color:${COLOR.muted};line-height:1.6">
                <a href="${unsubscribeUrl}" style="color:${COLOR.muted};text-decoration:underline">Se désabonner de ces e-mails</a>
              </p>`
                  : ''
              }
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildEmailHtml(prenom, coproprieteNom, unsubscribeUrl) {
  const COLOR = {
    blue: '#1d4ed8',
    text: '#111827',
    muted: '#6b7280',
  };

  const prenomStr = prenom ? `Bonjour <strong>${h(prenom)}</strong>,` : 'Bonjour,';
  const contextSubject = coproprieteNom
    ? `Avis%20Mon%20Syndic%20B%C3%A9n%C3%A9vole%20%E2%80%94%20${encodeURIComponent(coproprieteNom)}`
    : 'Avis%20Mon%20Syndic%20B%C3%A9n%C3%A9vole';

  const reasons = [
    {
      label: '💸 Trop cher',
      subjectTag: 'Trop%20cher',
      body: "Bonjour%20Fabien%2C%0A%0AVoici%20ce%20qui%20m'a%20frein%C3%A9%20%3A%20Le%20prix%20%2F%20le%20tarif.%0A%0A",
    },
    {
      label: '🔧 Fonctionnalité manquante',
      subjectTag: 'Fonctionnalit%C3%A9%20manquante',
      body: "Bonjour%20Fabien%2C%0A%0AVoici%20la%20fonctionnalit%C3%A9%20qu'il%20me%20manque%20%3A%20%0A%0A",
    },
    {
      label: '⏳ Pas eu le temps',
      subjectTag: 'Pas%20eu%20le%20temps',
      body: "Bonjour%20Fabien%2C%0A%0AJe%20n'ai%20pas%20encore%20eu%20le%20temps%20de%20tester%20la%20plateforme.%0A%0A",
    },
    {
      label: '📊 J’utilise une autre solution',
      subjectTag: 'Autre%20solution',
      body: "Bonjour%20Fabien%2C%0A%0AJ'utilise%20une%20autre%20solution%20(Excel%2C%20autre%20logiciel...).%0A%0A",
    },
    {
      label: '✏️ Autre',
      subjectTag: 'Autre%20raison',
      body: "Bonjour%20Fabien%2C%0A%0AVoici%20ce%20qui%20m'a%20frein%C3%A9%20%3A%20%0A%0A",
    },
  ];

  const reasonButtonsHtml = reasons
    .map(
      ({ label, subjectTag, body }) => `
  <tr>
    <td style="padding:4px 0">
      <a href="mailto:${CONTACT_EMAIL}?subject=${contextSubject}%20%E2%80%94%20${subjectTag}&body=${body}"
         style="display:block;padding:12px 18px;font-size:14px;color:${COLOR.blue};background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;text-decoration:none;font-weight:600;text-align:center">
        ${h(label)}
      </a>
    </td>
  </tr>`,
    )
    .join('\n');

  const content = `
<h1 style="margin:0 0 6px;font-size:20px;font-weight:700;color:${COLOR.text}">Votre avis nous aiderait à améliorer Mon Syndic Bénévole</h1>
${coproprieteNom ? `<p style="margin:0 0 20px;font-size:13px;color:${COLOR.muted}">${h(coproprieteNom)}</p>` : '<div style="margin-bottom:20px"></div>'}

<p style="margin:0 0 16px;font-size:15px;color:${COLOR.text}">${prenomStr}</p>

<p style="margin:0 0 16px;font-size:14px;color:${COLOR.text};line-height:1.6">
  Vous avez créé un compte sur <strong>Mon Syndic Bénévole</strong>, mais vous n’avez pas encore choisi d’abonnement.
</p>

<p style="margin:0 0 12px;font-size:14px;color:${COLOR.text};line-height:1.6">
  Notre objectif avec Mon Syndic Bénévole est simple : <strong>faciliter au maximum la gestion quotidienne d’une copropriété lorsque l’on est syndic bénévole</strong>.
</p>

<p style="margin:0 0 8px;font-size:14px;color:${COLOR.text};line-height:1.6">
  La plateforme vous permet notamment de :
</p>

<ul style="margin:0 0 16px;padding-left:20px;font-size:14px;color:${COLOR.text};line-height:1.7">
  <li>centraliser les copropriétaires, lots et tantièmes ;</li>
  <li>préparer votre budget et vos appels de fonds ;</li>
  <li>gérer le fonds travaux ALUR ;</li>
  <li>préparer et organiser vos assemblées générales ;</li>
  <li>centraliser les documents de la copropriété ;</li>
  <li>donner aux copropriétaires un accès clair aux informations qui les concernent.</li>
</ul>

<p style="margin:0 0 20px;font-size:14px;color:${COLOR.text};line-height:1.6">
  Le but : <strong>moins de fichiers Excel, moins de documents dispersés et surtout moins de temps passé sur l’administratif.</strong>
</p>

<p style="margin:0 0 16px;font-size:14px;color:${COLOR.text};line-height:1.6">
  Mais si vous n’avez pas encore choisi de poursuivre avec Mon Syndic Bénévole, votre avis m’intéresse particulièrement.
</p>

<p style="margin:0 0 12px;font-size:15px;font-weight:700;color:${COLOR.text};line-height:1.6">
  Qu’est-ce qui vous a freiné jusqu’à présent ?
</p>

<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px">
  ${reasonButtonsHtml}
</table>

<p style="margin:0 0 16px;font-size:14px;color:${COLOR.text};line-height:1.6">
  Le prix ? Une fonctionnalité manquante ? Un manque de temps pour tester la plateforme ? Quelque chose de peu clair ou de compliqué à utiliser ?
</p>

<p style="margin:0 0 16px;font-size:14px;color:${COLOR.text};line-height:1.6">
  Vous pouvez simplement répondre à cet e-mail, même en une phrase.<br>
  Chaque retour m’aide directement à améliorer Mon Syndic Bénévole.
</p>

<p style="margin:24px 0 0;font-size:14px;color:${COLOR.text};line-height:1.6">
  Merci d’avance pour votre aide,<br><br>
  <strong>Fabien</strong><br>
  <span style="color:${COLOR.muted}">Mon Syndic Bénévole</span>
</p>`;

  return wrapEmail(
    content,
    'Votre avis nous aide à améliorer la plateforme pour tous les syndics bénévoles.',
    unsubscribeUrl,
  );
}

function sendResendEmail(to, subject, html) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({ from: FROM, to, subject, html });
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
            if (res.statusCode >= 200 && res.statusCode < 300) {
              resolve(parsed);
            } else {
              reject(new Error(parsed.message || `Erreur HTTP ${res.statusCode}`));
            }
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

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ── Exécution principale ─────────────────────────────────────────────────────
(async () => {
  const args = process.argv.slice(2);
  const testArg = args.find((a) => a.startsWith('--test='));
  const isSend = args.includes('--send');
  const isDryRun = args.includes('--dry-run') || (!testArg && !isSend);

  const testEmail = testArg ? testArg.split('=')[1].trim().toLowerCase() : null;

  const SUBJECT = 'Votre avis nous aiderait à améliorer Mon Syndic Bénévole';

  console.log('============================================================');
  console.log(' Campaign: Commercial Survey (Membres sans abonnement actif)');
  console.log('============================================================');

  if (testEmail) {
    console.log(`\n[MODE TEST] Envoi d'un e-mail de test à : ${testEmail}`);

    const { data: testProfile } = await supabase
      .from('profiles')
      .select('id, full_name, prenom')
      .eq('email', testEmail)
      .maybeSingle();

    const prenom = testProfile?.prenom || testProfile?.full_name?.split(' ')[0] || null;
    const unsubUrl = buildUnsubscribeUrl(testProfile?.id || 'test-user-id');

    const html = buildEmailHtml(prenom, 'Copropriété de test', unsubUrl);

    try {
      const resendRes = await sendResendEmail(testEmail, SUBJECT, html);
      console.log(`[SUCCÈS] E-mail de test envoyé avec succès ! Message ID: ${resendRes.id}`);
    } catch (e) {
      console.error(`[ERREUR] Échec de l'envoi de l'e-mail de test :`, e.message);
    }
    return;
  }

  // Fetch target audience
  console.log('\nChargement de la base d\'utilisateurs...');

  const [{ data: profiles, error: pErr }, { data: copros, error: cErr }, { data: events }] =
    await Promise.all([
      supabase
        .from('profiles')
        .select('id, email, full_name, prenom, unsubscribe_marketing, email_bounced_hard, suspended_at'),
      supabase.from('coproprietes').select('id, syndic_id, nom, plan'),
      supabase
        .from('user_events')
        .select('user_email')
        .eq('event_type', 'commercial_feedback_survey_sent'),
    ]);

  if (pErr) {
    console.error('[ERREUR] Impossible de charger les profils :', pErr.message);
    process.exit(1);
  }
  if (cErr) {
    console.error('[ERREUR] Impossible de charger les copropriétés :', cErr.message);
    process.exit(1);
  }

  // Active copro syndic IDs
  const activeSyndicIds = new Set(
    (copros || [])
      .filter((c) => c.plan === 'actif' || c.plan === 'essai')
      .map((c) => c.syndic_id)
      .filter(Boolean),
  );

  // Already received email
  const alreadySentEmails = new Set(
    (events || []).map((e) => (e.user_email || '').trim().toLowerCase()).filter(Boolean),
  );

  // Copro name map
  const coproNameBySyndic = new Map();
  for (const c of copros || []) {
    if (c.syndic_id && c.nom) {
      if (!coproNameBySyndic.has(c.syndic_id)) {
        coproNameBySyndic.set(c.syndic_id, c.nom);
      }
    }
  }

  const eligibleProfiles = (profiles || []).filter((p) => {
    if (!p.email) return false;
    const emailNorm = p.email.trim().toLowerCase();
    if (p.unsubscribe_marketing) return false;
    if (p.email_bounced_hard) return false;
    if (p.suspended_at) return false;
    if (activeSyndicIds.has(p.id)) return false;
    if (alreadySentEmails.has(emailNorm)) return false;
    return true;
  });

  console.log(`\nStatistiques de la base :`);
  console.log(`- Nombre total de profils inscrit(e)s : ${profiles.length}`);
  console.log(`- Syndics avec abonnement actif ou essai : ${activeSyndicIds.size}`);
  console.log(`- Déjà reçus précédemment : ${alreadySentEmails.size}`);
  console.log(`- Total éligibles pour l'envoi : ${eligibleProfiles.length}`);

  if (eligibleProfiles.length === 0) {
    console.log('\nAucun destinataire éligible trouvé.');
    return;
  }

  if (isDryRun) {
    console.log('\n[MODE DRY-RUN / SIMULATION] Aucun e-mail n\'a été envoyé.');
    console.log('\nDestinataires éligibles :');
    eligibleProfiles.forEach((p, idx) => {
      const prenom = p.prenom || p.full_name?.split(' ')[0] || 'Inconnu';
      const coproNom = coproNameBySyndic.get(p.id) || 'Aucune copropriété enregistrée';
      console.log(`  ${idx + 1}. ${p.email} (Prénom: ${prenom}, Copro: ${coproNom})`);
    });
    console.log('\nPour lancer l\'envoi réel à l\'ensemble de ces membres, exécutez :');
    console.log('  node scripts/send-commercial-survey.js --send');
    console.log('\nPour faire un test sur votre adresse :');
    console.log('  node scripts/send-commercial-survey.js --test=votre.email@exemple.com');
    return;
  }

  if (isSend) {
    console.log(`\n[LANCEMENT ENVOI MASSIF] Démarrage de l'envoi pour ${eligibleProfiles.length} membre(s)...`);

    let countSuccess = 0;
    let countError = 0;

    for (let i = 0; i < eligibleProfiles.length; i++) {
      const p = eligibleProfiles[i];
      const emailNorm = p.email.trim().toLowerCase();
      const prenom = p.prenom || p.full_name?.split(' ')[0] || null;
      const coproNom = coproNameBySyndic.get(p.id) || null;
      const unsubUrl = buildUnsubscribeUrl(p.id);

      const html = buildEmailHtml(prenom, coproNom, unsubUrl);

      process.stdout.write(`[${i + 1}/${eligibleProfiles.length}] Envoi à ${emailNorm}... `);

      try {
        const resendRes = await sendResendEmail(emailNorm, SUBJECT, html);
        const providerMessageId = resendRes.id;

        // Enregistrer dans email_deliveries
        await supabase.from('email_deliveries').insert({
          provider_message_id: providerMessageId,
          template_key: 'commercial_feedback_survey',
          status: 'sent',
          recipient_email: emailNorm,
          recipient_user_id: p.id,
          subject: SUBJECT,
          legal_event_type: 'commercial_marketing',
          payload: { coproNom, trigger: 'batch_campaign' },
          sent_at: new Date().toISOString(),
        });

        // Logger dans user_events
        await supabase.from('user_events').insert({
          user_id: p.id,
          user_email: emailNorm,
          event_type: 'commercial_feedback_survey_sent',
          label: 'E-mail commercial sondage avis envoyé',
        });

        console.log(`OK (ID: ${providerMessageId})`);
        countSuccess++;
      } catch (e) {
        console.log(`ÉCHEC (${e.message})`);

        // Enregistrer l'échec dans email_deliveries
        await supabase.from('email_deliveries').insert({
          template_key: 'commercial_feedback_survey',
          status: 'failed',
          recipient_email: emailNorm,
          recipient_user_id: p.id,
          subject: SUBJECT,
          legal_event_type: 'commercial_marketing',
          last_error: e.message,
        });

        countError++;
      }

      // Petite temporisation (200ms) pour respecter les rate-limits Resend
      await sleep(200);
    }

    console.log('\n============================================================');
    console.log(` Résultat de la campagne :`);
    console.log(` - Succès : ${countSuccess}`);
    console.log(` - Échecs : ${countError}`);
    console.log('============================================================');
  }
})();
