import { describe, expect, it } from 'vitest';
import {
  buildHealthAlertSubject,
  classifyResendResponse,
  evaluateEmailDeliveries,
  evaluateEnvVars,
  evaluateStripeWebhookEvents,
  REQUIRED_ENV_VARS,
  summarizeHealth,
} from '../health-checks';

describe('classifyResendResponse', () => {
  it('signale une clé invalide comme critique', () => {
    const result = classifyResendResponse(400, { name: 'validation_error', message: 'API key is invalid' }, 'a@b.fr');
    expect(result.status).toBe('critical');
    expect(result.detail).toContain('API key is invalid');
  });

  it('accepte une clé restreinte à l\'envoi', () => {
    expect(classifyResendResponse(401, { name: 'restricted_api_key' }, 'a@b.fr').status).toBe('ok');
  });

  it('exige un domaine d\'envoi vérifié', () => {
    const body = { data: [{ name: 'b.fr', status: 'pending' }] };
    expect(classifyResendResponse(200, body, 'a@b.fr').status).toBe('critical');
    expect(classifyResendResponse(200, { data: [{ name: 'b.fr', status: 'verified' }] }, 'a@b.fr').status).toBe('ok');
  });
});

describe('evaluateEmailDeliveries', () => {
  it('est critique si une erreur de clé API n\'a été suivie d\'aucun envoi réussi', () => {
    const rows = [
      { status: 'sent', last_error: null, created_at: '2026-12-17T06:00:00Z' },
      { status: 'failed', last_error: 'API key is invalid', created_at: '2026-12-17T07:54:00Z' },
    ];
    expect(evaluateEmailDeliveries(rows).status).toBe('critical');
  });

  it('considère l\'erreur de clé résolue si un envoi réussi est plus récent', () => {
    const rows = [
      { status: 'failed', last_error: 'API key is invalid', created_at: '2026-12-17T07:54:00Z' },
      { status: 'sent', last_error: null, created_at: '2026-12-17T15:53:00Z' },
    ];
    expect(evaluateEmailDeliveries(rows).status).toBe('ok');
  });

  it('n\'avertit que pour quelques échecs isolés', () => {
    const rows = [
      { status: 'sent', last_error: null },
      { status: 'sent', last_error: null },
      { status: 'failed', last_error: 'mailbox unavailable' },
    ];
    expect(evaluateEmailDeliveries(rows).status).toBe('warning');
  });

  it('est ok sans échec', () => {
    expect(evaluateEmailDeliveries([{ status: 'sent', last_error: null }]).status).toBe('ok');
  });
});

describe('evaluateStripeWebhookEvents', () => {
  const now = new Date('2026-12-17T10:00:00Z');

  it('est critique si un webhook a échoué', () => {
    const rows = [{ status: 'failed', received_at: '2026-12-17T08:00:00Z', failure_reason: 'boom' }];
    expect(evaluateStripeWebhookEvents(rows, now).status).toBe('critical');
  });

  it('avertit pour un webhook bloqué en processing', () => {
    const rows = [{ status: 'processing', received_at: '2026-12-17T09:00:00Z', failure_reason: null }];
    expect(evaluateStripeWebhookEvents(rows, now).status).toBe('warning');
  });
});

describe('evaluateEnvVars', () => {
  it('liste les variables manquantes', () => {
    const env = Object.fromEntries(REQUIRED_ENV_VARS.map(({ name }) => [name, 'x']));
    expect(evaluateEnvVars(env).status).toBe('ok');

    env.UNSUBSCRIBE_SECRET = '  ';
    const result = evaluateEnvVars(env);
    expect(result.status).toBe('critical');
    expect(result.detail).toContain('UNSUBSCRIBE_SECRET');
  });
});

describe('summarizeHealth / buildHealthAlertSubject', () => {
  it('priorise le critique sur l\'avertissement', () => {
    const summary = summarizeHealth([
      { id: 'a', label: 'A', status: 'warning', detail: '' },
      { id: 'b', label: 'B', status: 'critical', detail: '' },
    ]);
    expect(summary).toEqual({ status: 'critical', critical: 1, warning: 1 });
    expect(buildHealthAlertSubject(summary)).toContain('[ALERTE]');
  });
});
