// Confirmation d'une demande de suppression de compte, réactivable pendant le délai.
import { wrapEmail, ctaButton, h, COLOR } from './base';

export const ACCOUNT_DELETION_SUBJECT = 'Votre compte sera supprimé — Mon Syndic Bénévole';

export function buildAccountDeletionEmail({ dateLabel, loginUrl }: { dateLabel: string; loginUrl: string }): string {
  const content = `
<h1 style="margin:0 0 16px;font-size:22px;font-weight:700;color:${COLOR.text}">Votre compte est désactivé</h1>

<p style="margin:0 0 16px;font-size:14px;color:${COLOR.text};line-height:1.6">
  Nous avons bien reçu votre demande de suppression. Votre compte et vos données personnelles seront
  <strong>définitivement supprimés le ${h(dateLabel)}</strong>. Les abonnements de vos copropriétés ne seront pas renouvelés.
</p>

<p style="margin:0 0 4px;font-size:14px;color:${COLOR.text};line-height:1.6">
  Vous avez changé d’avis ? Connectez-vous avant cette date et cliquez sur « Réactiver mon compte ».
</p>

${ctaButton('Me connecter →', loginUrl)}

<p style="margin:0;font-size:13px;color:${COLOR.muted};line-height:1.5">
  Vous n’êtes pas à l’origine de cette demande ? Réactivez votre compte puis changez votre mot de passe.
  Pour une suppression immédiate, contactez le support.
</p>`;

  return wrapEmail(content, COLOR.blue, `Suppression définitive prévue le ${dateLabel}`);
}
