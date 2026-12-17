// ============================================================
// Vérifications de santé de la production (cron quotidien /api/cron/health-check)
// Chaque vérification renvoie un résultat ; aucune n'a d'effet de bord.
// ============================================================
import type Stripe from 'stripe';
import { alertBanner, BRAND_NAME, COLOR, h, infoRow, infoTable, wrapEmail } from '@/lib/emails/base';

export type HealthStatus = 'ok' | 'warning' | 'critical';

export type HealthCheckResult = {
  id: string;
  label: string;
  status: HealthStatus;
  detail: string;
};

const CHECK_TIMEOUT_MS = 15_000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const REQUIRED_ENV_VARS: ReadonlyArray<{ name: string; label: string }> = [
  { name: 'NEXT_PUBLIC_SUPABASE_URL', label: 'URL Supabase' },
  { name: 'NEXT_PUBLIC_SUPABASE_ANON_KEY', label: 'Clé Supabase anon' },
  { name: 'SUPABASE_SERVICE_ROLE_KEY', label: 'Clé Supabase service role' },
  { name: 'RESEND_API_KEY', label: 'Clé Resend' },
  { name: 'RESEND_WEBHOOK_SECRET', label: 'Secret webhook Resend' },
  { name: 'EMAIL_FROM', label: 'Adresse expéditeur' },
  { name: 'STRIPE_SECRET_KEY', label: 'Clé Stripe' },
  { name: 'STRIPE_WEBHOOK_SECRET', label: 'Secret webhook Stripe' },
  { name: 'STRIPE_PRICE_ESSENTIEL', label: 'Prix Stripe Essentiel' },
  { name: 'STRIPE_PRICE_CONFORT', label: 'Prix Stripe Confort' },
  { name: 'STRIPE_PRICE_ILLIMITE', label: 'Prix Stripe Illimité' },
  { name: 'CRON_SECRET', label: 'Secret des crons' },
  { name: 'UNSUBSCRIBE_SECRET', label: 'Secret des liens de désinscription' },
];

async function guarded(
  id: string,
  label: string,
  run: () => Promise<Omit<HealthCheckResult, 'id' | 'label'>>,
): Promise<HealthCheckResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`délai dépassé (${CHECK_TIMEOUT_MS / 1000} s)`)), CHECK_TIMEOUT_MS);
      }),
    ]);
    return { id, label, ...result };
  } catch (error) {
    return { id, label, status: 'critical', detail: error instanceof Error ? error.message : 'erreur inconnue' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ── Évaluations pures (testées unitairement) ─────────────────────────────────

export function evaluateEnvVars(env: Record<string, string | undefined>): Omit<HealthCheckResult, 'id' | 'label'> {
  const missing = REQUIRED_ENV_VARS.filter(({ name }) => !env[name]?.trim()).map(({ name }) => name);
  if (missing.length === 0) return { status: 'ok', detail: 'Toutes les variables requises sont définies.' };
  return { status: 'critical', detail: `Variables manquantes : ${missing.join(', ')}.` };
}

export function classifyResendResponse(
  httpStatus: number,
  body: { name?: string; message?: string; data?: Array<{ name?: string; status?: string }> } | null,
  fromEmail: string | undefined,
): Omit<HealthCheckResult, 'id' | 'label'> {
  // Une clé « envoi uniquement » ne peut pas lister les domaines mais reste valide.
  if (httpStatus === 401 && body?.name === 'restricted_api_key') {
    return { status: 'ok', detail: 'Clé Resend valide (accès restreint à l’envoi).' };
  }
  if (httpStatus !== 200) {
    return { status: 'critical', detail: `Resend refuse la clé API (HTTP ${httpStatus}${body?.message ? ` — ${body.message}` : ''}).` };
  }

  const domain = fromEmail?.split('@')[1]?.trim().toLowerCase();
  if (!domain) return { status: 'warning', detail: 'Clé valide, mais EMAIL_FROM est absent ou invalide.' };

  const match = (body?.data ?? []).find((d) => d.name?.toLowerCase() === domain);
  if (!match) return { status: 'critical', detail: `Le domaine d’envoi ${domain} est absent de Resend.` };
  if (match.status !== 'verified') {
    return { status: 'critical', detail: `Le domaine d’envoi ${domain} n’est plus vérifié dans Resend (statut : ${match.status}).` };
  }
  return { status: 'ok', detail: `Clé valide, domaine ${domain} vérifié.` };
}

export function evaluateEmailDeliveries(
  rows: Array<{ status: string | null; last_error: string | null; created_at?: string | null }>,
): Omit<HealthCheckResult, 'id' | 'label'> {
  const total = rows.length;
  const failed = rows.filter((r) => r.status === 'failed');
  if (failed.length === 0) return { status: 'ok', detail: `${total} email(s) sur 24 h, aucun échec.` };

  const timeOf = (row: { created_at?: string | null }) => (row.created_at ? new Date(row.created_at).getTime() : 0);
  const isAuthError = (row: { last_error: string | null }) => /api key|unauthori[sz]ed|forbidden|restricted|invalid.*key/i.test(row.last_error ?? '');

  // Une erreur de clé est globale : un envoi réussi plus récent prouve que le problème est résolu.
  const lastSuccess = Math.max(0, ...rows.filter((r) => r.status !== 'failed' && r.status !== 'queued').map(timeOf));
  const unresolvedAuthFailures = failed.filter((r) => isAuthError(r) && timeOf(r) > lastSuccess);
  const otherFailures = failed.filter((r) => !isAuthError(r));
  const resolvedCount = failed.length - unresolvedAuthFailures.length - otherFailures.length;

  const sample = (unresolvedAuthFailures[0] ?? otherFailures[0] ?? failed[0]).last_error ?? 'raison inconnue';

  if (unresolvedAuthFailures.length > 0) {
    return { status: 'critical', detail: `${unresolvedAuthFailures.length} email(s) en échec sur ${total} en 24 h, aucun envoi réussi depuis (ex. : ${sample}).` };
  }
  if (otherFailures.length >= 5 && otherFailures.length / total >= 0.5) {
    return { status: 'critical', detail: `${otherFailures.length} email(s) en échec sur ${total} en 24 h (ex. : ${sample}).` };
  }
  if (otherFailures.length > 0) {
    return { status: 'warning', detail: `${otherFailures.length} email(s) en échec sur ${total} en 24 h (ex. : ${sample}).` };
  }
  return { status: 'ok', detail: `${resolvedCount} échec(s) de clé API en 24 h, résolus : des envois ont réussi depuis.` };
}

export function evaluateStripeWebhookEvents(
  rows: Array<{ status: string; received_at: string; failure_reason: string | null }>,
  now: Date = new Date(),
): Omit<HealthCheckResult, 'id' | 'label'> {
  const failed = rows.filter((r) => r.status === 'failed');
  if (failed.length > 0) {
    const reason = failed.find((r) => r.failure_reason)?.failure_reason ?? 'raison inconnue';
    return { status: 'critical', detail: `${failed.length} webhook(s) Stripe en échec sur 24 h (ex. : ${reason}).` };
  }

  const stuck = rows.filter((r) => r.status === 'processing' && now.getTime() - new Date(r.received_at).getTime() > 30 * 60 * 1000);
  if (stuck.length > 0) {
    return { status: 'warning', detail: `${stuck.length} webhook(s) Stripe bloqués en « processing » depuis plus de 30 min.` };
  }
  return { status: 'ok', detail: `${rows.length} webhook(s) Stripe sur 24 h, aucun échec.` };
}

export function summarizeHealth(results: HealthCheckResult[]): { status: HealthStatus; critical: number; warning: number } {
  const critical = results.filter((r) => r.status === 'critical').length;
  const warning = results.filter((r) => r.status === 'warning').length;
  return { status: critical > 0 ? 'critical' : warning > 0 ? 'warning' : 'ok', critical, warning };
}

// ── Vérifications réseau ─────────────────────────────────────────────────────

export function checkEnvironment(env: Record<string, string | undefined>): HealthCheckResult {
  return { id: 'env', label: 'Variables d’environnement', ...evaluateEnvVars(env) };
}

export function checkSite(siteUrl: string): Promise<HealthCheckResult> {
  return guarded('site', 'Site web', async () => {
    const paths = ['/', '/login', '/api/health'];
    const failures: string[] = [];
    let slowest = 0;

    for (const path of paths) {
      const startedAt = Date.now();
      const response = await fetch(`${siteUrl}${path}`, { cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(10_000) });
      slowest = Math.max(slowest, Date.now() - startedAt);
      if (response.status !== 200) failures.push(`${path} → HTTP ${response.status}`);
    }

    if (failures.length > 0) return { status: 'critical', detail: failures.join(' ; ') };
    if (slowest > 5000) return { status: 'warning', detail: `Site accessible mais lent (${slowest} ms).` };
    return { status: 'ok', detail: `Pages principales accessibles (${slowest} ms max).` };
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseLike = any;

export function checkSupabase(
  admin: SupabaseLike,
  config: { url: string | undefined; anonKey: string | undefined },
): Promise<HealthCheckResult> {
  return guarded('supabase', 'Base de données et authentification', async () => {
    const { error } = await admin.from('admin_users').select('user_id').limit(1);
    if (error) return { status: 'critical', detail: `Requête service role refusée : ${error.message}` };

    if (!config.url || !config.anonKey) return { status: 'critical', detail: 'URL ou clé anon Supabase absente.' };
    const auth = await fetch(`${config.url}/auth/v1/settings`, {
      headers: { apikey: config.anonKey },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (auth.status !== 200) return { status: 'critical', detail: `Supabase Auth répond HTTP ${auth.status} (clé anon invalide ?).` };

    return { status: 'ok', detail: 'Base de données et authentification opérationnelles.' };
  });
}

export function checkStorage(admin: SupabaseLike): Promise<HealthCheckResult> {
  return guarded('storage', 'Stockage des documents', async () => {
    const { error } = await admin.storage.getBucket('documents');
    if (error) return { status: 'critical', detail: `Bucket « documents » inaccessible : ${error.message}` };
    return { status: 'ok', detail: 'Bucket « documents » accessible.' };
  });
}

export function checkResend(apiKey: string | undefined, fromEmail: string | undefined): Promise<HealthCheckResult> {
  return guarded('resend', 'Envoi d’emails (Resend)', async () => {
    if (!apiKey) return { status: 'critical', detail: 'RESEND_API_KEY est absente.' };
    const response = await fetch('https://api.resend.com/domains', {
      headers: { Authorization: `Bearer ${apiKey}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    const body = await response.json().catch(() => null);
    return classifyResendResponse(response.status, body, fromEmail);
  });
}

export function checkEmailDeliveries(admin: SupabaseLike, now: Date = new Date()): Promise<HealthCheckResult> {
  return guarded('email-deliveries', 'Emails envoyés (24 h)', async () => {
    const { data, error } = await admin
      .from('email_deliveries')
      .select('status, last_error, created_at')
      .gte('created_at', new Date(now.getTime() - DAY_MS).toISOString())
      .limit(5000);
    if (error) return { status: 'critical', detail: `Lecture de email_deliveries impossible : ${error.message}` };
    return evaluateEmailDeliveries(data ?? []);
  });
}

export function checkStripe(
  stripe: Stripe,
  config: { siteUrl: string; priceIds: Array<{ label: string; id: string | undefined }> },
): Promise<HealthCheckResult> {
  return guarded('stripe', 'Paiements (Stripe)', async () => {
    await stripe.balance.retrieve();

    const problems: string[] = [];
    for (const { label, id } of config.priceIds) {
      if (!id) continue;
      try {
        const price = await stripe.prices.retrieve(id);
        if (!price.active) problems.push(`prix ${label} désactivé`);
      } catch {
        problems.push(`prix ${label} introuvable`);
      }
    }

    const host = new URL(config.siteUrl).hostname;
    const endpoints = await stripe.webhookEndpoints.list({ limit: 100 });
    const forSite = endpoints.data.filter((e) => {
      try { return new URL(e.url).hostname === host; } catch { return false; }
    });
    if (forSite.length === 0) problems.push('aucun endpoint webhook configuré pour ce site');
    else if (!forSite.some((e) => e.status === 'enabled')) problems.push('endpoint webhook désactivé');

    if (problems.length > 0) return { status: 'critical', detail: `${problems.join(' ; ')}.` };
    return { status: 'ok', detail: 'Clé valide, prix actifs, webhook activé.' };
  });
}

export function checkStripeWebhookEvents(admin: SupabaseLike, now: Date = new Date()): Promise<HealthCheckResult> {
  return guarded('stripe-webhooks', 'Webhooks Stripe (24 h)', async () => {
    const { data, error } = await admin
      .from('stripe_webhook_events')
      .select('status, received_at, failure_reason')
      .gte('received_at', new Date(now.getTime() - DAY_MS).toISOString())
      .limit(5000);
    if (error) return { status: 'critical', detail: `Lecture de stripe_webhook_events impossible : ${error.message}` };
    return evaluateStripeWebhookEvents(data ?? [], now);
  });
}

export async function checkRedis(config: { url: string | undefined; token: string | undefined }): Promise<HealthCheckResult> {
  const result = await guarded('redis', 'Limitation de débit (Upstash Redis)', async () => {
    if (!config.url?.trim() || !config.token?.trim()) {
      return { status: 'warning', detail: 'Upstash Redis non configuré : limitation de débit locale uniquement.' };
    }
    const response = await fetch(`${config.url.trim()}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.token.trim()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([['PING']]),
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return { status: 'warning', detail: `Upstash Redis répond HTTP ${response.status} : limitation de débit dégradée.` };
    return { status: 'ok', detail: 'Upstash Redis opérationnel.' };
  });

  // Le rate limiter retombe sur un compteur local : jamais critique.
  return result.status === 'critical'
    ? { ...result, status: 'warning', detail: `Upstash Redis injoignable (${result.detail}) : limitation de débit locale uniquement.` }
    : result;
}

// ── Email d'alerte ───────────────────────────────────────────────────────────

const STATUS_COLOR: Record<HealthStatus, string> = { ok: COLOR.green, warning: COLOR.amber, critical: COLOR.red };
const STATUS_LABEL: Record<HealthStatus, string> = { ok: 'OK', warning: 'Avertissement', critical: 'CRITIQUE' };

export function buildHealthAlertSubject(summary: { critical: number; warning: number }): string {
  if (summary.critical > 0) {
    return `[ALERTE] ${summary.critical} erreur${summary.critical > 1 ? 's' : ''} critique${summary.critical > 1 ? 's' : ''} détectée${summary.critical > 1 ? 's' : ''} — ${BRAND_NAME}`;
  }
  return `[Avertissement] ${summary.warning} point${summary.warning > 1 ? 's' : ''} à vérifier — ${BRAND_NAME}`;
}

export function buildHealthAlertEmail(results: HealthCheckResult[], adminUrl: string, forcedTest = false): string {
  const summary = summarizeHealth(results);
  const problems = results.filter((r) => r.status !== 'ok');
  const okCount = results.length - problems.length;

  const rows = problems
    .map((r) => infoRow(
      `${h(r.label)} — ${STATUS_LABEL[r.status]}`,
      h(r.detail),
      `color:${STATUS_COLOR[r.status]}`,
    ))
    .join('');

  const banner = summary.status === 'critical'
    ? alertBanner('Une ou plusieurs erreurs critiques nécessitent une action rapide.', COLOR.red, '#fef2f2')
    : summary.status === 'warning'
      ? alertBanner('Aucune erreur critique, mais des points sont à vérifier.', COLOR.amber, '#fffbeb')
      : alertBanner('Test d’alerte : toutes les vérifications sont au vert.', COLOR.green, '#f0fdf4');

  const content = `
<h1 style="margin:0 0 6px;font-size:20px;font-weight:700;color:${COLOR.text}">Contrôle quotidien de la production</h1>
<p style="margin:0 0 4px;font-size:13px;color:${COLOR.muted}">${forcedTest ? 'Alerte de test — ' : ''}${okCount} vérification(s) OK sur ${results.length}.</p>
${banner}
${rows ? infoTable(rows) : ''}
<p style="margin:16px 0 0;font-size:13px;color:${COLOR.muted}">Détail et historique : <a href="${adminUrl}" style="color:${COLOR.blue}">${h(adminUrl)}</a></p>`;

  return wrapEmail(content, STATUS_COLOR[summary.status], 'Une vérification de santé a détecté un problème en production.');
}
