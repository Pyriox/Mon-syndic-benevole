// E-mail aux copropriétaires d'une copropriété qui n'a plus de syndic.
import { wrapEmail, ctaButton, h, COLOR, CONTACT_EMAIL, SITE_URL } from './base';

export function buildOrphanNoticeSubject(coproNom: string, dateLabel: string): string {
  return `${coproNom} : données supprimées le ${dateLabel} sans nouveau syndic`;
}

export function buildOrphanNoticeEmail({ coproNom, dateLabel }: { coproNom: string; dateLabel: string }): string {
  const mailto = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`Reprise de la copropriété ${coproNom}`)}`;
  const content = `
<h1 style="margin:0 0 16px;font-size:22px;font-weight:700;color:${COLOR.text}">Votre copropriété n’a plus de syndic</h1>

<p style="margin:0 0 16px;font-size:14px;color:${COLOR.text};line-height:1.6">
  La copropriété <strong>${h(coproNom)}</strong> n’a plus de syndic sur Mon Syndic Bénévole.
  Sans reprise, ses données (lots, copropriétaires, comptes, documents) seront
  <strong>définitivement supprimées le ${h(dateLabel)}</strong>.
</p>

<p style="margin:0 0 4px;font-size:14px;color:${COLOR.text};line-height:1.6">
  Vous avez été désigné syndic, ou vous souhaitez récupérer des informations&nbsp;? Écrivez-nous avant cette date.
</p>

${ctaButton('Nous écrire →', mailto)}

<p style="margin:0;font-size:12px;color:${COLOR.muted};line-height:1.6">
  Vous recevez ce message parce que votre adresse figure parmi les copropriétaires de ${h(coproNom)}.
  <a href="${SITE_URL}/politique-confidentialite" style="color:${COLOR.muted}">Politique de confidentialité</a>
</p>`;

  return wrapEmail(content, COLOR.blue, `Suppression prévue le ${dateLabel}`);
}
