import { getCanonicalSiteUrl } from '@/lib/site-url';

// ============================================================
// Base layout partagé pour tous les e-mails transactionnels.
// Design : minimaliste, compatible tous clients mail.
// ============================================================

export const SITE_URL = getCanonicalSiteUrl();
export const CONTACT_EMAIL = 'contact@mon-syndic-benevole.fr';
export const BRAND_NAME = 'Mon Syndic Bénévole';

// Palette
export const COLOR = {
  blue:   '#1d4ed8',
  amber:  '#b45309',
  red:    '#b91c1c',
  green:  '#16a34a',
  text:   '#111827',
  muted:  '#6b7280',
  border: '#e5e7eb',
  bg:     '#f4f6f8',
  white:  '#ffffff',
} as const;

/**
 * Wraps `innerHtml` in the shared email shell.
 *
 * @param innerHtml      - The content between header and footer
 * @param accentColor    - Top border accent color (hex)
 * @param preheader      - Short text shown in inbox preview (after subject)
 * @param unsubscribeUrl - Optional unsubscribe URL (required for COMMERCIAL emails per LCEN art. L.34-5)
 */
export function wrapEmail(innerHtml: string, accentColor: string = COLOR.blue, preheader?: string, unsubscribeUrl?: string): string {
  // The preheader padding trick hides the rest of the email body from inbox snippets
  const preheaderHtml = preheader
    ? `<!-- Préheader : visible dans la liste inbox avant d'ouvrir l'e-mail -->
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;color:${COLOR.bg}">
  ${preheader}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;
</div>`
    : '';
  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${BRAND_NAME}</title>
</head>
<body style="margin:0;padding:0;background:${COLOR.bg};font-family:-apple-system,BlinkMacSystemFont,Arial,Helvetica,sans-serif;-webkit-font-smoothing:antialiased">
${preheaderHtml}
  <table width="100%" cellpadding="0" cellspacing="0" style="background:${COLOR.bg};padding:32px 16px">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:580px">

          <!-- CARD -->
          <tr>
            <td style="background:${COLOR.white};border-radius:10px;border-top:3px solid ${accentColor};box-shadow:0 1px 4px rgba(0,0,0,0.07);overflow:hidden">

              <!-- En-tête logo -->
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="padding:22px 32px 18px;border-bottom:1px solid ${COLOR.border}">
                    <span style="font-size:14px;font-weight:700;color:${COLOR.text};letter-spacing:-0.2px">
                      Mon Syndic Bénévole
                    </span>
                  </td>
                </tr>
              </table>

              <!-- Contenu -->
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="padding:28px 32px 32px">
                    ${innerHtml}
                  </td>
                </tr>
              </table>

            </td>
          </tr>

          <!-- Pied de page -->
          <tr>
            <td style="padding:20px 0 4px" align="center">
              <p style="margin:0;font-size:12px;color:${COLOR.muted};line-height:1.6">
                ${BRAND_NAME} · <a href="${SITE_URL}" style="color:${COLOR.muted};text-decoration:underline">mon-syndic-benevole.fr</a>
              </p>
              ${unsubscribeUrl ? `<p style="margin:8px 0 0;font-size:11px;color:${COLOR.muted};line-height:1.6">
                <a href="${h(unsubscribeUrl)}" style="color:${COLOR.muted};text-decoration:underline">Se désabonner de ces rappels</a>
              </p>` : ''}
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// ---- Helpers ----------------------------------------------------------------

/** Échappe les caractères HTML dangereux */
export function h(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatDateFR(dateStr: string): string {
  const raw = String(dateStr ?? '').trim();
  if (!raw) return '';

  const normalized = raw.includes('T') ? raw : `${raw}T00:00:00`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return '';

  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/Paris',
  }).format(date);
}

export function formatEurosFR(n: number): string {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n);
}

/**
 * Footer légal pour les e-mails envoyés aux copropriétaires en vertu d'une
 * obligation légale ou contractuelle (appels de fonds, convocations, PV d'AG…).
 * Ces e-mails ne comportent PAS de lien de désabonnement — mentionner explicitement
 * la base légale est une exigence RGPD (art. 13).
 */
export function legalFooter(coproprieteNom: string): string {
  return `
<table width="100%" cellpadding="0" cellspacing="0" style="margin-top:28px;border-top:1px solid ${COLOR.border}">
  <tr>
    <td style="padding-top:14px">
      <p style="margin:0;font-size:12px;color:${COLOR.muted};line-height:1.7">
        Cet e-mail vous est adressé en tant que copropriétaire de
        <strong>${h(coproprieteNom)}</strong>. Il est transmis par votre syndic
        bénévole dans le cadre de ses obligations légales au titre de la loi
        n°&nbsp;65-557 du 10&nbsp;juillet&nbsp;1965 fixant le statut de la copropriété
        des immeubles bâtis. Il ne constitue pas un e-mail commercial.
      </p>
      <p style="margin:6px 0 0;font-size:11px;color:${COLOR.muted}">
        <a href="${SITE_URL}/politique-confidentialite"
           style="color:${COLOR.muted};text-decoration:underline">Politique de confidentialité</a>
      </p>
    </td>
  </tr>
</table>`;
}

/** Bouton CTA inline-table pour compatibilité max */
export function ctaButton(label: string, href: string, color: string = COLOR.blue): string {
  return `
<table cellpadding="0" cellspacing="0" style="margin:24px 0">
  <tr>
    <td style="border-radius:7px;background:${color}">
      <a href="${href}"
         style="display:inline-block;padding:13px 28px;color:#fff;font-size:14px;font-weight:700;text-decoration:none;border-radius:7px;letter-spacing:0.1px">
        ${label}
      </a>
    </td>
  </tr>
</table>`;
}

/** Bloc info (label gris + valeur) */
export function infoRow(label: string, value: string, valueStyle = ''): string {
  return `
<tr>
  <td style="padding:7px 0;border-bottom:1px solid ${COLOR.border}">
    <span style="font-size:12px;color:${COLOR.muted};display:block;margin-bottom:2px">${label}</span>
    <span style="font-size:14px;font-weight:600;color:${COLOR.text}${valueStyle ? ';' + valueStyle : ''}">${value}</span>
  </td>
</tr>`;
}

/** Tableau de données (liste de infoRow) */
export function infoTable(rows: string): string {
  return `
<table width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0;border-top:1px solid ${COLOR.border}">
  ${rows}
</table>`;
}

/** Bannière d'alerte */
export function alertBanner(text: string, color: string, bgColor: string): string {
  return `
<table width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0">
  <tr>
    <td style="background:${bgColor};border-left:3px solid ${color};border-radius:0 6px 6px 0;padding:12px 16px">
      <p style="margin:0;font-size:13px;color:${color};font-weight:600;line-height:1.5">${text}</p>
    </td>
  </tr>
</table>`;
}
