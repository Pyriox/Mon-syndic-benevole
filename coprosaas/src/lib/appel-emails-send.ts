// ============================================================
// Envoi des avis et rappels d'un appel de fonds
// Utilisé par l'émission, l'envoi manuel et le cron quotidien.
// ============================================================
import 'server-only';

import { Resend } from 'resend';
import type { createAdminClient } from '@/lib/supabase/admin';
import { buildAppelEmail, buildAppelEmailSubject, type AppelEmailType } from '@/lib/emails/appel-de-fonds';
import { trackEmailDelivery } from '@/lib/email-delivery';
import { getSuppressedEmails, normalizeSuppressionEmail } from '@/lib/email-suppression';

const resend = new Resend(process.env.RESEND_API_KEY);
const FROM = `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'noreply@mon-syndic-benevole.fr'}>`;
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://www.mon-syndic-benevole.fr';
const CHUNK_SIZE = 10;

export type AppelCoproprietaireRow = { nom: string; prenom: string; email: string | null; user_id: string | null };
export type AppelLigneRow = {
  montant_du: number;
  regularisation_ajustement: number | null;
  coproprietaires: AppelCoproprietaireRow | AppelCoproprietaireRow[] | null;
};

const TEMPLATE_KEYS: Record<AppelEmailType, string> = {
  avis: 'appel_avis',
  rappel: 'appel_rappel',
  rappel_j1: 'appel_rappel_j1',
  mise_en_demeure: 'appel_mise_en_demeure',
};

function legalEventType(type: AppelEmailType): string {
  if (type === 'avis') return 'appel_de_fonds_avis';
  if (type === 'mise_en_demeure') return 'appel_de_fonds_rappel_impaye';
  return 'appel_de_fonds_rappel';
}

export interface AppelEmailResult {
  sent: number;
  failed: number;
  errors: string[];
  unpaid: number;
  withoutEmail: number;
  suppressed: number;
}

/** Envoie un message à chaque copropriétaire dont la ligne est impayée. */
export async function sendAppelEmails({ admin, appel, coproprieteNom, type, payload }: {
  admin: ReturnType<typeof createAdminClient>;
  appel: { id: string; copropriete_id: string; titre: string; date_echeance: string };
  coproprieteNom: string;
  type: AppelEmailType;
  payload: Record<string, unknown>;
}): Promise<AppelEmailResult> {
  const { data: lignes, error } = await admin
    .from('lignes_appels_de_fonds')
    .select('montant_du, regularisation_ajustement, coproprietaires(nom, prenom, email, user_id)')
    .eq('appel_de_fonds_id', appel.id)
    .eq('paye', false)
    .gt('montant_du', 0);
  if (error) throw new Error(`Lecture des lignes impossible : ${error.message}`);

  const rows = ((lignes ?? []) as unknown as AppelLigneRow[]).flatMap((ligne) => {
    const cop = Array.isArray(ligne.coproprietaires) ? ligne.coproprietaires[0] : ligne.coproprietaires;
    return cop ? [{ cop, montantDu: ligne.montant_du, report: ligne.regularisation_ajustement ?? 0 }] : [];
  });

  const resolved = await Promise.all(rows.map(async (row) => {
    let email = row.cop.email ?? '';
    if (!email && row.cop.user_id) {
      const { data } = await admin.auth.admin.getUserById(row.cop.user_id);
      email = data?.user?.email ?? '';
    }
    return { ...row, email };
  }));

  const blocked = await getSuppressedEmails(resolved.map((row) => row.email).filter(Boolean));
  const withEmail = resolved.filter((row) => row.email);
  const recipients = withEmail.filter((row) => !blocked.has(normalizeSuppressionEmail(row.email)));

  const result: AppelEmailResult = {
    sent: 0,
    failed: 0,
    errors: [],
    unpaid: rows.length,
    withoutEmail: resolved.length - withEmail.length,
    suppressed: withEmail.length - recipients.length,
  };

  // Lots de 10 pour respecter la limite de débit de Resend.
  for (let i = 0; i < recipients.length; i += CHUNK_SIZE) {
    await Promise.all(recipients.slice(i, i + CHUNK_SIZE).map(async ({ cop, email, montantDu, report }) => {
      const subject = buildAppelEmailSubject({
        type,
        coproprieteNom,
        dateEcheance: appel.date_echeance,
        montantDu: type === 'avis' ? montantDu : undefined,
      });

      const response = await resend.emails.send({
        from: FROM,
        to: email,
        subject,
        html: buildAppelEmail({
          type,
          prenom: cop.prenom,
          nom: cop.nom,
          coproprieteNom,
          titre: appel.titre,
          montantDu,
          regularisationAjustement: report,
          dateEcheance: appel.date_echeance,
          espaceUrl: cop.user_id ? `${SITE_URL}/dashboard` : `${SITE_URL}/login`,
        }),
      });

      if (response.error) {
        result.failed++;
        result.errors.push(`${email}: ${response.error.message}`);
      } else {
        result.sent++;
      }

      await trackEmailDelivery({
        providerMessageId: response.data?.id,
        templateKey: TEMPLATE_KEYS[type],
        status: response.error ? 'failed' : 'sent',
        recipientEmail: email,
        recipientUserId: cop.user_id,
        coproprieteId: appel.copropriete_id,
        appelDeFondsId: appel.id,
        subject,
        legalEventType: legalEventType(type),
        legalReference: appel.id,
        payload,
        lastError: response.error?.message ?? null,
      });
    }));
  }

  return result;
}
