// ============================================================
// Template e-mail — Sondage commercial pour inscrits sans abonnement actif
// ============================================================

import { wrapEmail, h, COLOR, CONTACT_EMAIL } from './base';

export interface CommercialSurveyEmailParams {
  prenom: string | null;
  coproprieteNom?: string | null;
  unsubscribeUrl?: string;
}

export const COMMERCIAL_SURVEY_SUBJECT = 'Votre avis nous aiderait à améliorer Mon Syndic Bénévole';

export function buildCommercialSurveyEmail(params: CommercialSurveyEmailParams): string {
  const { prenom, coproprieteNom, unsubscribeUrl } = params;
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
    COLOR.blue,
    'Votre avis nous aide à améliorer la plateforme pour tous les syndics bénévoles.',
    unsubscribeUrl,
  );
}
