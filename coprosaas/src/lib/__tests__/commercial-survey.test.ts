import { describe, expect, it } from 'vitest';
import {
  COMMERCIAL_SURVEY_SUBJECT,
  buildCommercialSurveyEmail,
} from '../emails/commercial-survey';

describe('Commercial Survey Email Template', () => {
  it('has the correct subject line', () => {
    expect(COMMERCIAL_SURVEY_SUBJECT).toBe(
      'Votre avis nous aiderait à améliorer Mon Syndic Bénévole',
    );
  });

  it('renders prenom, survey buttons and unsubscribe link in HTML', () => {
    const html = buildCommercialSurveyEmail({
      prenom: 'Fabien',
      coproprieteNom: 'Résidence Les Pins',
      unsubscribeUrl: 'https://www.mon-syndic-benevole.fr/api/unsubscribe?uid=123&token=xyz',
    });

    expect(html).toContain('Bonjour <strong>Fabien</strong>,');
    expect(html).toContain('Résidence Les Pins');
    expect(html).toContain('Trop cher');
    expect(html).toContain('Fonctionnalité manquante');
    expect(html).toContain('Pas eu le temps');
    expect(html).toContain('J’utilise une autre solution');
    expect(html).toContain('Autre');
    expect(html).toContain('mailto:contact@mon-syndic-benevole.fr');
    expect(html).toContain('https://www.mon-syndic-benevole.fr/api/unsubscribe?uid=123&amp;token=xyz');
    expect(html).toContain('Fabien');
    expect(html).toContain('Mon Syndic Bénévole');
  });

  it('handles missing prenom and coproprieteNom gracefully', () => {
    const html = buildCommercialSurveyEmail({
      prenom: null,
      coproprieteNom: null,
    });

    expect(html).toContain('Bonjour,');
    expect(html).toContain('mailto:contact@mon-syndic-benevole.fr');
    expect(html).toContain('Fabien');
  });
});
