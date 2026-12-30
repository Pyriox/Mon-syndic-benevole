import { describe, expect, it } from 'vitest';
import { computeEmailStats, formatPercent } from './admin-email-stats';
import { emailTemplateCategory, emailTemplateLabel } from './admin-email-labels';

const NOW = Date.parse('2026-12-30T12:00:00Z');
const daysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

describe('statistiques de délivrabilité', () => {
  it('calcule les taux sur les envois confirmés et ignore ceux hors période', () => {
    const { overall, byTemplate } = computeEmailStats([
      { template_key: 'appel_avis', status: 'delivered', created_at: daysAgo(1) },
      { template_key: 'appel_avis', status: 'opened', created_at: daysAgo(2) },
      { template_key: 'appel_avis', status: 'bounced', created_at: daysAgo(3) },
      { template_key: 'welcome', status: 'sent', created_at: daysAgo(4) },
      { template_key: 'welcome', status: 'clicked', created_at: daysAgo(100) },
    ], 30, NOW);

    expect(overall).toMatchObject({ total: 4, delivered: 2, opened: 1, incidents: 1, unconfirmed: 1 });
    expect(overall.deliveryRate).toBeCloseTo(2 / 3);
    expect(overall.openRate).toBeCloseTo(1 / 2);
    expect(byTemplate.map((row) => row.templateKey)).toEqual(['appel_avis', 'welcome']);
    expect(byTemplate[1].deliveryRate).toBeNull();
    expect(formatPercent(byTemplate[1].deliveryRate)).toBe('—');
  });
});

describe('libellés des e-mails', () => {
  it('libelle les types d’onboarding, de vœux et d’abandon de paiement', () => {
    expect(emailTemplateLabel('syndic_onboarding_j14')).toBe('Onboarding syndic J+14');
    expect(emailTemplateLabel('season_greetings_2026_subscribers')).toBe('Vœux 2026 (abonnés)');
    expect(emailTemplateLabel('type_inconnu')).toBe('type inconnu');
  });

  it('classe les envois sans type légal par famille', () => {
    expect(emailTemplateCategory('syndic_onboarding_j2')).toBe('Onboarding');
    expect(emailTemplateCategory('season_greetings_2026_non_subscribers')).toBe('Marketing');
    expect(emailTemplateCategory('subscription_trial_started')).toBe('Abonnement');
    expect(emailTemplateCategory('appel_rappel')).toBe('Copropriété');
    expect(emailTemplateCategory('signup_confirmation')).toBe('Compte');
  });
});
