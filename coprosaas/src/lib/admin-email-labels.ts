// Libellés des e-mails suivis, partagés entre /admin/emails et son export CSV.
import type { EmailStatusFilter } from '@/lib/admin-list-filters';

const STATUS_LABELS: Record<EmailStatusFilter, string> = {
  all: 'Tous',
  trouble: 'À traiter',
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
  ag_annulation: 'Annulation d’AG',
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
  syndic_onboarding_j2: 'Onboarding syndic J+2',
  syndic_onboarding_j7: 'Onboarding syndic J+7',
  syndic_onboarding_j14: 'Onboarding syndic J+14',
  syndic_onboarding_j21: 'Onboarding syndic J+21',
  syndic_onboarding_j30: 'Onboarding syndic J+30',
  dormant_account_warning: 'Avertissement compte inactif',
  season_greetings_2026_subscribers: 'Vœux 2026 (abonnés)',
  season_greetings_2026_non_subscribers: 'Vœux 2026 (non-abonnés)',
  subscription_checkout_abandon_j1: 'Paiement abandonné J+1',
  subscription_checkout_abandon_j3: 'Paiement abandonné J+3',
  subscription_trial_started: 'Début d’essai',
  subscription_trial_ending_j7: 'Fin d’essai J-7',
  subscription_trial_to_paid: 'Essai passé en abonnement payant',
  subscription_created: 'Abonnement créé',
  trial_survey_j1: 'Sondage après essai J+1',
  ag_convocation_manquante: 'Alerte convocation AG manquante',
};

export type EmailCategory = 'Copropriété' | 'Compte' | 'Abonnement' | 'Onboarding' | 'Marketing' | 'Support' | 'Autre';

/** Famille d'un envoi, pour remplacer le libellé générique quand il n'a pas de type légal. */
export function emailTemplateCategory(templateKey: string | null): EmailCategory {
  if (!templateKey) return 'Autre';
  if (/^(ag_|appel_|orphan_copro|invitation|incident_)/.test(templateKey)) return 'Copropriété';
  if (templateKey.startsWith('syndic_onboarding_')) return 'Onboarding';
  if (/^(season_greetings|commercial_|trial_survey|dormant_account|subscription_checkout_abandon)/.test(templateKey)) return 'Marketing';
  if (templateKey.startsWith('subscription_')) return 'Abonnement';
  if (/^(signup_confirmation|welcome|password_reset|account_deletion)/.test(templateKey)) return 'Compte';
  if (/^(support_|contact_)/.test(templateKey)) return 'Support';
  return 'Autre';
}

export function emailStatusLabel(status: EmailStatusFilter): string {
  return STATUS_LABELS[status] ?? STATUS_LABELS.all;
}

export function emailTemplateLabel(templateKey: string | null): string {
  if (!templateKey) return 'Email transactionnel';
  return TEMPLATE_LABELS[templateKey] ?? templateKey.replace(/_/g, ' ');
}
