// ============================================================
// Copropriétés sans syndic (cron quotidien) :
//   J0  : les copropriétaires sont prévenus par e-mail
//   J+60: rappel
//   J+90: suppression définitive (au plus tôt 30 jours après le rappel)
// Le délai part de l'avertissement, pas de la perte du syndic : rien n'est
// supprimé sans préavis. Désigner un syndic annule le cycle (trigger SQL).
// ============================================================
import { Resend } from 'resend';
import type { SupabaseClient } from '@supabase/supabase-js';
import { deleteCoproprieteData } from '@/lib/delete-copropriete-data';
import { trackEmailDelivery } from '@/lib/email-delivery';
import { formatDateFR } from '@/lib/emails/base';
import { buildOrphanNoticeEmail, buildOrphanNoticeSubject } from '@/lib/emails/orphan-copro';

export const ORPHAN_REMIND_AFTER_DAYS = 60;
export const ORPHAN_DELETE_AFTER_DAYS = 90;
export const ORPHAN_MIN_NOTICE_DAYS = 30;

const DAY_MS = 86_400_000;
const MAX_NOTICES_PER_RUN = 50;
const MAX_DELETIONS_PER_RUN = 10;
const BATCH_SIZE = 100; // limite de l'API d'envoi groupé Resend
// Un abonnement en cours ou impayé : la situation se règle à la main.
const PROTECTED_PLANS = '(actif,passe_du)';

const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);

/** Date de suppression d'une copropriété avertie à `notifiedAt`, rappelée à `remindedAt`. */
export function orphanDeletionDate(notifiedAt: Date, remindedAt?: Date | null): Date {
  const standard = addDays(notifiedAt, ORPHAN_DELETE_AFTER_DAYS);
  const afterReminder = remindedAt ? addDays(remindedAt, ORPHAN_MIN_NOTICE_DAYS) : standard;
  return afterReminder > standard ? afterReminder : standard;
}

export type OrphanRetentionResult = {
  notified: number;
  reminded: number;
  deleted: number;
  failed: string[];
  error: string | null;
};

type OrphanRow = { id: string; nom: string; orphan_notified_at: string | null };

/** Envoie l'avertissement à chaque copropriétaire, individuellement. `false` : à retenter. */
async function sendNotice(admin: SupabaseClient, copro: OrphanRow, deletionDate: Date): Promise<boolean> {
  const { data, error } = await admin.from('coproprietaires').select('email').eq('copropriete_id', copro.id);
  if (error) return false;
  const recipients = [...new Set((data ?? []).map((row) => String(row.email ?? '').trim().toLowerCase()).filter(Boolean))];
  if (recipients.length === 0) return true; // personne à prévenir : le délai court quand même

  const resend = new Resend(process.env.RESEND_API_KEY);
  const from = `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'noreply@mon-syndic-benevole.fr'}>`;
  const dateLabel = formatDateFR(deletionDate.toISOString());
  const subject = buildOrphanNoticeSubject(copro.nom, dateLabel);
  const html = buildOrphanNoticeEmail({ coproNom: copro.nom, dateLabel });

  let sent = 0;
  for (let start = 0; start < recipients.length; start += BATCH_SIZE) {
    const batch = recipients.slice(start, start + BATCH_SIZE);
    const result = await resend.batch.send(batch.map((to) => ({ from, to, subject, html })));
    if (result.error) {
      console.error('[orphan-retention] Envoi impossible', copro.id, result.error);
      continue;
    }
    sent += batch.length;
    for (const [index, recipientEmail] of batch.entries()) {
      // coproprieteId volontairement null : la preuve d'envoi survit à la suppression.
      await trackEmailDelivery({
        providerMessageId: result.data?.data?.[index]?.id ?? null,
        templateKey: 'orphan_copro_notice',
        status: 'sent',
        recipientEmail,
        coproprieteId: null,
        subject,
        legalEventType: 'orphan_copro_notice',
        legalReference: copro.id,
        payload: { trigger: 'cron', deletionDate: deletionDate.toISOString() },
        lastError: null,
      });
    }
  }
  // Un échec total est retenté ; un échec partiel ne doit pas renvoyer l'e-mail aux autres chaque jour.
  return sent > 0;
}

export async function processOrphanedCopros(admin: SupabaseClient, now: Date = new Date()): Promise<OrphanRetentionResult> {
  const result: OrphanRetentionResult = { notified: 0, reminded: 0, deleted: 0, failed: [], error: null };
  const orphans = () => admin
    .from('coproprietes')
    .select('id, nom, orphan_notified_at, orphan_reminded_at')
    .is('syndic_id', null)
    .not('plan', 'in', PROTECTED_PLANS);
  const mark = async (id: string, column: 'orphan_notified_at' | 'orphan_reminded_at') => {
    const { error } = await admin.from('coproprietes').update({ [column]: now.toISOString() }).eq('id', id).is('syndic_id', null);
    if (error) console.error('[orphan-retention] Marquage impossible', id, error.message);
  };

  const toNotify = await orphans().is('orphan_notified_at', null).limit(MAX_NOTICES_PER_RUN);
  if (toNotify.error) return { ...result, error: toNotify.error.message };
  for (const copro of (toNotify.data ?? []) as OrphanRow[]) {
    if (!(await sendNotice(admin, copro, orphanDeletionDate(now)))) continue;
    await mark(copro.id, 'orphan_notified_at');
    result.notified += 1;
  }

  const toRemind = await orphans()
    .is('orphan_reminded_at', null)
    .lte('orphan_notified_at', addDays(now, -ORPHAN_REMIND_AFTER_DAYS).toISOString())
    .limit(MAX_NOTICES_PER_RUN);
  if (toRemind.error) return { ...result, error: toRemind.error.message };
  for (const copro of (toRemind.data ?? []) as OrphanRow[]) {
    const deletionDate = orphanDeletionDate(new Date(copro.orphan_notified_at as string), now);
    if (!(await sendNotice(admin, copro, deletionDate))) continue;
    await mark(copro.id, 'orphan_reminded_at');
    result.reminded += 1;
  }

  const toDelete = await orphans()
    .lte('orphan_notified_at', addDays(now, -ORPHAN_DELETE_AFTER_DAYS).toISOString())
    .lte('orphan_reminded_at', addDays(now, -ORPHAN_MIN_NOTICE_DAYS).toISOString())
    .limit(MAX_DELETIONS_PER_RUN);
  if (toDelete.error) return { ...result, error: toDelete.error.message };
  for (const copro of (toDelete.data ?? []) as OrphanRow[]) {
    // Dernière vérification : la suppression est irréversible.
    const current = await admin.from('coproprietes').select('syndic_id').eq('id', copro.id).maybeSingle();
    if (current.error || !current.data || current.data.syndic_id) continue;
    const deletion = await deleteCoproprieteData(admin, copro.id);
    if (deletion.ok) {
      result.deleted += 1;
    } else {
      console.error('[orphan-retention] Suppression impossible', copro.id, deletion.error);
      result.failed.push(copro.id);
    }
  }

  return result;
}
