// ============================================================
// Route : GET /api/cron/health-check
// Cron quotidien (06h30 UTC, avant les envois de 07h00) — vérifie les
// dépendances critiques et alerte l'administrateur par e-mail ET en in-app.
// ?force_alert=1 : envoie l'alerte même sans erreur (test du circuit d'alerte).
// Renvoie HTTP 500 si une erreur critique est détectée (visible dans les logs de cron).
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';
import { createAdminClient } from '@/lib/supabase/admin';
import { stripe, STRIPE_PRICES } from '@/lib/stripe';
import { getCronAuthState } from '@/lib/cron-auth';
import { ADMIN_EMAIL } from '@/lib/admin-config';
import { getCanonicalSiteUrl } from '@/lib/site-url';
import { pushAdminAlert } from '@/lib/notification-center';
import {
  buildHealthAlertEmail,
  buildHealthAlertSubject,
  checkEmailDeliveries,
  checkEnvironment,
  checkRedis,
  checkResend,
  checkSite,
  checkStorage,
  checkStripe,
  checkStripeWebhookEvents,
  checkSupabase,
  summarizeHealth,
  type HealthCheckResult,
} from '@/lib/health-checks';

export const runtime = 'nodejs';
export const maxDuration = 60;

function getAlertRecipients(): string[] {
  const extra = (process.env.ALERT_EMAILS ?? '').split(',');
  return [...new Set([ADMIN_EMAIL, ...extra].map((email) => email.trim().toLowerCase()).filter(Boolean))];
}

export async function GET(req: NextRequest) {
  const cronAuth = getCronAuthState(req);
  if (!cronAuth.ok) {
    return NextResponse.json({ message: 'Unauthorized', ...cronAuth.debug }, { status: 401 });
  }

  const forceAlert = req.nextUrl.searchParams.get('force_alert') === '1';
  const siteUrl = getCanonicalSiteUrl();
  const env = process.env;

  const envResult = checkEnvironment(env);
  let results: HealthCheckResult[];

  try {
    const admin = createAdminClient();
    results = [
      envResult,
      ...(await Promise.all([
        checkSite(siteUrl),
        checkSupabase(admin, { url: env.NEXT_PUBLIC_SUPABASE_URL, anonKey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY }),
        checkStorage(admin),
        checkResend(env.RESEND_API_KEY, env.EMAIL_FROM),
        checkEmailDeliveries(admin),
        checkStripe(stripe, {
          siteUrl,
          priceIds: [
            { label: 'Essentiel', id: STRIPE_PRICES.essentiel },
            { label: 'Confort', id: STRIPE_PRICES.confort },
            { label: 'Illimité', id: STRIPE_PRICES.illimite },
          ],
        }),
        checkStripeWebhookEvents(admin),
        checkRedis({ url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN }),
      ])),
    ];
  } catch (error) {
    // Client Supabase impossible à créer : variables manquantes déjà signalées par checkEnvironment.
    results = [
      envResult,
      {
        id: 'init',
        label: 'Initialisation des vérifications',
        status: 'critical',
        detail: error instanceof Error ? error.message : 'erreur inconnue',
      },
    ];
  }

  const summary = summarizeHealth(results);
  const problems = results.filter((r) => r.status !== 'ok');
  let emailSent = false;
  let emailError: string | null = null;

  if (problems.length > 0 || forceAlert) {
    // L'alerte in-app est indépendante de Resend : elle reste disponible si l'envoi d'emails est lui-même en panne.
    try {
      await pushAdminAlert({
        title: summary.critical > 0 ? `${summary.critical} erreur(s) critique(s) en production` : 'Points à vérifier en production',
        body: problems.map((r) => `${r.label} : ${r.detail}`).join('\n').slice(0, 1000) || 'Test d’alerte.',
        href: '/admin/dashboard',
        severity: summary.critical > 0 ? 'danger' : 'warning',
        metadata: { source: 'health-check', results },
      });
    } catch (error) {
      console.error('[health-check] pushAdminAlert a échoué:', error);
    }

    try {
      const resend = new Resend(env.RESEND_API_KEY);
      const FROM = `Mon Syndic Bénévole <${env.EMAIL_FROM ?? 'noreply@mon-syndic-benevole.fr'}>`;
      const { error } = await resend.emails.send({
        from: FROM,
        to: getAlertRecipients(),
        subject: buildHealthAlertSubject(summary),
        html: buildHealthAlertEmail(results, `${siteUrl}/admin/dashboard`, forceAlert && problems.length === 0),
      });
      if (error) emailError = error.message;
      else emailSent = true;
    } catch (error) {
      emailError = error instanceof Error ? error.message : 'erreur inconnue';
    }

    if (emailError) console.error('[health-check] Alerte e-mail non envoyée:', emailError);
  }

  console.log('[health-check]', JSON.stringify({ status: summary.status, problems: problems.map((r) => `${r.id}:${r.status}`) }));

  return NextResponse.json(
    {
      ok: summary.status === 'ok',
      status: summary.status,
      critical: summary.critical,
      warning: summary.warning,
      alert_email_sent: emailSent,
      alert_email_error: emailError,
      results,
    },
    { status: summary.critical > 0 ? 500 : 200 },
  );
}
