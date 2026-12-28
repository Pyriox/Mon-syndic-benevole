// Libellés des e-mails suivis, partagés entre /admin/emails et son export CSV.
import type { EmailStatusFilter } from '@/lib/admin-list-filters';

const STATUS_LABELS: Record<EmailStatusFilter, string> = {
  all: 'Tous',
  trouble: 'Incidents',
  queued: 'En file',
  sent: 'Envoyé',
  delivered: 'Livré',
  opened: 'Ouvert',
  clicked: 'Cliqué',
  bounced: 'Bounce',
  complained: 'Plainte',
  failed: 'Échec',
};

const TEMPLATE_LABELS: Record<string, string> = {
  ag_convocation: 'Convocation AG',
  ag_convocation_reminder_j14: 'Relance convocation J-14',
  ag_convocation_reminder_j7: 'Relance convocation J-7',
  ag_convocation_unopened_relance: 'Relance convocation non ouverte',
  ag_pv: 'Procès-verbal AG',
  ag_ended_syndic_notification: 'Notification fin d’AG',
  invitation: 'Invitation copropriétaire',
  signup_confirmation: 'Confirmation de compte',
  resend_import: 'Email Resend importé',
  support_reply: 'Réponse support',
  support_client_reply_notification: 'Réponse client support',
  welcome: 'Bienvenue / confirmation',
  password_reset: 'Réinitialisation mot de passe',
  account_deletion_scheduled: 'Suppression de compte programmée',
  orphan_copro_notice: 'Copropriété sans syndic',
  appel_avis: 'Avis d’appel de fonds',
  appel_rappel: 'Rappel d’appel de fonds J-7',
  appel_rappel_j1: 'Relance d’appel de fonds J+1',
  appel_mise_en_demeure: 'Rappel d’impayé appel de fonds',
  appel_syndic_impayes_j0: 'Récapitulatif syndic des impayés J0',
  appel_brouillon_rappel: 'Rappel brouillon appel de fonds',
  incident_resolved: 'Incident résolu',
  contact_notification: 'Notification formulaire contact',
  subscription_trial_ending_j3: 'Fin d’essai J-3',
  subscription_cancelled: 'Abonnement résilié',
  subscription_payment_failed: 'Paiement échoué',
  commercial_feedback_survey: 'Sondage avis non-abonnés',
};

export function emailStatusLabel(status: EmailStatusFilter): string {
  return STATUS_LABELS[status] ?? STATUS_LABELS.all;
}

export function emailTemplateLabel(templateKey: string | null): string {
  if (!templateKey) return 'Email transactionnel';
  return TEMPLATE_LABELS[templateKey] ?? templateKey.replace(/_/g, ' ');
}
