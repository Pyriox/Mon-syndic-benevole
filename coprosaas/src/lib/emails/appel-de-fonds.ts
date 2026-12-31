// ============================================================
// Templates e-mail — Appels de fonds
// Utilisé par /api/appels-de-fonds/[id]/publier et /api/cron/rappels-appels
// ============================================================

import { wrapEmail, h, formatDateFR, formatEurosFR, infoTable, infoRow, alertBanner, ctaButton, legalFooter, COLOR, SITE_URL } from './base';
import { getParisDateInputValue } from '@/lib/utils';

// `mise_en_demeure` est conservé comme clé interne legacy pour compatibilité,
// mais l'e-mail envoyé au copropriétaire est un simple rappel d'impayé.
export type AppelEmailType = 'avis' | 'rappel' | 'rappel_j1' | 'mise_en_demeure';

export interface AppelEmailParams {
  type: AppelEmailType;
  prenom: string;
  nom: string;
  coproprieteNom: string;
  titre: string;
  montantDu: number;
  regularisationAjustement?: number;
  dateEcheance: string;
  espaceUrl?: string;
}

const ACCENT: Record<AppelEmailType, string> = {
  avis:            COLOR.blue,
  rappel:          COLOR.amber,
  rappel_j1:       COLOR.amber,
  mise_en_demeure: COLOR.red,
};

const SUBJECTS: Record<AppelEmailType, string> = {
  avis:            'Avis d\'appel de fonds',
  rappel:          'Rappel de paiement',
  rappel_j1:       'Relance de paiement',
  mise_en_demeure: 'Rappel d\'impayé',
};

export function buildAppelEmailSubject(params: {
  type: AppelEmailType;
  coproprieteNom: string;
  dateEcheance: string;
  /** Montant individuel dû — utilisé pour enrichir le sujet de l'avis initial (P2.a) */
  montantDu?: number;
}): string {
  // P2.a : le sujet de l'avis initial inclut le montant pour augmenter le taux d'ouverture.
  const avisPrefix = params.montantDu
    ? `Appel de fonds de ${formatEurosFR(params.montantDu)} — ${params.coproprieteNom}`
    : `Avis d'appel de fonds — ${params.coproprieteNom}`;

  const prefixes: Record<AppelEmailType, string> = {
    avis:            avisPrefix,
    rappel:          `Rappel de paiement — ${params.coproprieteNom}`,
    // P2.b : évite d'afficher une date passée dans le sujet de la relance post-échéance.
    rappel_j1:       `Règlement en attente — ${params.coproprieteNom}`,
    mise_en_demeure: `Rappel d'impayé — ${params.coproprieteNom}`,
  };

  // P2.b : pas de suffixe de date pour rappel_j1 (la date serait déjà dépassée).
  const dateSuffix = params.type !== 'rappel_j1'
    ? ` — Échéance ${formatDateFR(params.dateEcheance)}`
    : '';

  return `${prefixes[params.type]}${dateSuffix} — Mon Syndic Bénévole`;
}

const MS_PER_DAY = 86_400_000;

/** Nombre de jours entre aujourd'hui (Paris) et l'échéance ; négatif si elle est passée. */
function daysUntil(dateEcheance: string, today: string): number {
  return Math.round((Date.parse(dateEcheance.slice(0, 10)) - Date.parse(today)) / MS_PER_DAY);
}

export function buildAppelEmail(params: AppelEmailParams): string {
  const { type, prenom, nom, coproprieteNom, titre, montantDu, regularisationAjustement = 0, dateEcheance } = params;
  const days = daysUntil(dateEcheance, getParisDateInputValue(new Date().toISOString()));
  const overdueDays = Math.max(-days, 0);
  const plural = (count: number) => (count > 1 ? 's' : '');
  const dueIn = days > 1 ? `dans <strong>${days} jours</strong>` : days === 1 ? '<strong>demain</strong>' : "<strong>aujourd'hui</strong>";
  const color   = ACCENT[type];
  const dateStr = formatDateFR(dateEcheance);
  const montant = formatEurosFR(montantDu);
  const espaceUrl = params.espaceUrl ?? `${SITE_URL}/login`;
  const hasRegularisation = Math.abs(regularisationAjustement) > 0.0001;
  const regularisationLabel = regularisationAjustement > 0
    ? 'Report de solde débiteur régularisé dans cet appel'
    : 'Report de solde créditeur régularisé dans cet appel';

  const intro: Record<AppelEmailType, string> = {
    avis: `Un avis d'appel de fonds est disponible pour la copropriété <strong>${h(coproprieteNom)}</strong>.`,
    rappel: `Cet appel de fonds pour la copropriété <strong>${h(coproprieteNom)}</strong> arrive à échéance ${dueIn}.`,
    rappel_j1: `Nous n'avons pas encore enregistré votre règlement pour la copropriété <strong>${h(coproprieteNom)}</strong>. L'échéance de cet appel de fonds est <strong>dépassée depuis ${overdueDays} jour${plural(overdueDays)}</strong>.`,
    mise_en_demeure: `Votre règlement pour l'appel de fonds de la copropriété <strong>${h(coproprieteNom)}</strong> n'a pas été enregistré à ce jour. <strong>${overdueDays} jour${plural(overdueDays)} se sont écoulés depuis l'échéance</strong> de cet appel.`,
  };

  const closing: Record<AppelEmailType, string> = {
    avis: `<p style="margin:20px 0 0;font-size:14px;color:${COLOR.muted}">Merci d'effectuer votre règlement avant la date d'échéance.</p><p style="margin:10px 0 0;font-size:13px;color:${COLOR.muted}">Vous pouvez retrouver cet avis dans votre espace copropriétaire.</p>`,
    rappel: `<p style="margin:20px 0 0;font-size:14px;color:${COLOR.muted}">Merci de régulariser votre situation avant l'échéance.</p><p style="margin:10px 0 0;font-size:13px;color:${COLOR.muted}">Si vous avez déjà réglé cet appel, vous pouvez ignorer ce message ou contacter votre syndic afin que votre situation soit mise à jour.</p>`,
    rappel_j1: `${alertBanner(
      'L\'échéance est désormais dépassée. Merci de vérifier votre virement ou de contacter votre syndic si le paiement a déjà été effectué.',
      COLOR.amber, '#fffbeb'
    )}<p style="margin:20px 0 0;font-size:14px;color:${COLOR.muted}">Si vous avez déjà payé, vous pouvez ignorer ce message : votre syndic mettra votre situation à jour dès l'encaissement confirmé.</p>`,
    mise_en_demeure: `${alertBanner(
      'Conformément à la loi n°65-557 du 10 juillet 1965, tout copropriétaire est tenu de verser sa quote-part des charges dans les délais fixés par l\'assemblée. Si vous avez déjà effectué ce règlement, contactez votre syndic pour qu\'il mette votre situation à jour.',
      COLOR.red, '#fff5f5'
    )}<p style="margin:20px 0 0;font-size:14px;color:${COLOR.muted}">En cas de difficulté, rapprochez-vous de votre syndic pour convenir d\'un arrangement.</p>`,
  };

  const preheader: Record<AppelEmailType, string> = {
    avis: 'Un nouvel appel de fonds est disponible dans votre espace copropriétaire',
    rappel: 'Un appel de fonds arrive bientôt à échéance',
    rappel_j1: 'Un appel de fonds reste impayé après son échéance',
    mise_en_demeure: 'Un appel de fonds reste signalé comme impayé',
  };

  const content = `
<h1 style="margin:0 0 6px;font-size:20px;font-weight:700;color:${COLOR.text}">${SUBJECTS[type]}</h1>
<p style="margin:0 0 20px;font-size:13px;color:${COLOR.muted}">${h(coproprieteNom)}</p>

<p style="margin:0 0 16px;font-size:15px;color:${COLOR.text}">Bonjour <strong>${h(prenom)} ${h(nom)}</strong>,</p>
<p style="margin:0;font-size:14px;color:${COLOR.text};line-height:1.6">${intro[type]}</p>

${infoTable(
  infoRow('Objet', h(titre)) +
  (hasRegularisation ? infoRow('Régularisation', `${regularisationLabel} (${formatEurosFR(regularisationAjustement)})`) : '') +
  infoRow('Montant dû', montant, `font-size:18px;color:${color}`) +
  infoRow('Date d\'échéance', dateStr)
)}

${hasRegularisation ? `<p style="margin:10px 0 0;font-size:12px;color:${COLOR.muted}">Ce report est imputé dans le montant dû de cet appel de fonds.</p>` : ''}

${ctaButton(type === 'avis' ? 'Accéder à mon espace copropriétaire →' : 'Consulter mon espace copropriétaire →', espaceUrl, type === 'mise_en_demeure' ? COLOR.red : COLOR.blue)}

${closing[type]}

${legalFooter(coproprieteNom)}`;

  return wrapEmail(content, color, preheader[type]);
}

