// ============================================================
// Route : GET /api/cron/resilie-data-retention
// Cron quotidien — conservation des données après résiliation :
//   J+60 : e-mail d'avertissement au syndic (suppression 30 jours plus tard)
//   J+90 : suppression définitive de la copropriété (au plus tôt 30 jours
//          après l'avertissement)
// Une réactivation du plan remet resilie_at à NULL (trigger SQL) et sort
// la copropriété du cycle.
// Idempotence : coproprietes.resilie_deletion_warned_at.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';
import { createAdminClient } from '@/lib/supabase/admin';
import { getCronAuthState } from '@/lib/cron-auth';
import { trackEmailDelivery } from '@/lib/email-delivery';
import { pushAdminAlert } from '@/lib/notification-center';
import { formatDateFR } from '@/lib/emails/base';
import {
  buildResilieDeletionWarningEmail,
  buildResilieDeletionWarningSubject,
} from '@/lib/emails/subscription';
import { deleteCoproprieteData } from '@/lib/delete-copropriete-data';
import { computeDeletionDate, deletionCutoffs, warningCutoff } from '@/lib/resilie-retention';

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://www.mon-syndic-benevole.fr';
const FROM = `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'noreply@mon-syndic-benevole.fr'}>`;
const MAX_DELETIONS_PER_RUN = 10;

type ResilieCopro = {
  id: string;
  nom: string;
  syndic_id: string | null;
  resilie_at: string;
};

export async function GET(req: NextRequest) {
  const cronAuth = getCronAuthState(req);
  if (!cronAuth.ok) {
    return NextResponse.json({ message: 'Unauthorized', ...cronAuth.debug }, { status: 401 });
  }

  const admin = createAdminClient();
  const resend = new Resend(process.env.RESEND_API_KEY);
  const now = new Date();

  // ── 1. Avertissements (J+60) ────────────────────────────────────────────────
  const { data: toWarn, error: warnQueryError } = await admin
    .from('coproprietes')
    .select('id, nom, syndic_id, resilie_at')
    .eq('plan', 'resilie')
    .not('resilie_at', 'is', null)
    .is('resilie_deletion_warned_at', null)
    .lte('resilie_at', warningCutoff(now));

  if (warnQueryError) {
    console.error('[resilie-retention] Erreur lecture avertissements:', warnQueryError.message);
    return NextResponse.json({ error: warnQueryError.message }, { status: 500 });
  }

  let warningsSent = 0;
  let warningsWithoutRecipient = 0;

  for (const copro of (toWarn ?? []) as ResilieCopro[]) {
    try {
      const { data: profile } = copro.syndic_id
        ? await admin.from('profiles').select('email, full_name, prenom').eq('id', copro.syndic_id).maybeSingle()
        : { data: null };
      const email = profile?.email?.trim().toLowerCase() ?? null;

      if (email) {
        const deletionDate = formatDateFR(
          computeDeletionDate(new Date(copro.resilie_at), now).toISOString().slice(0, 10),
        );
        const prenom = profile?.prenom?.trim() || (profile?.full_name ?? '').split(' ')[0] || null;
        const subject = buildResilieDeletionWarningSubject(copro.nom);
        const html = buildResilieDeletionWarningEmail({
          prenom,
          coproprieteNom: copro.nom,
          deletionDate,
          abonnementUrl: `${SITE_URL}/abonnement`,
        });

        const result = await resend.emails.send({ from: FROM, to: email, subject, html });

        // coproprieteId volontairement null : la preuve d'envoi survit à la suppression de la copropriété.
        await trackEmailDelivery({
          providerMessageId: result.data?.id ?? null,
          templateKey: 'resilie_deletion_warning',
          status: result.error ? 'failed' : 'sent',
          recipientEmail: email,
          coproprieteId: null,
          subject,
          legalEventType: 'resilie_deletion_warning',
          legalReference: copro.id,
          payload: { trigger: 'cron', deletionDate },
          lastError: result.error?.message ?? null,
        });

        if (result.error) {
          console.error('[resilie-retention] Erreur envoi avertissement', copro.id, result.error);
          continue; // nouvelle tentative au prochain passage
        }

        await admin.from('user_events').insert({
          user_id: copro.syndic_id,
          user_email: email,
          event_type: 'resilie_deletion_warning_sent',
          label: `Avertissement suppression des données envoyé — ${copro.nom} (suppression le ${deletionDate})`,
          copropriete_id: copro.id,
        });
        warningsSent++;
      } else {
        // Aucun syndic joignable : on déclenche tout de même le délai de 30 jours.
        warningsWithoutRecipient++;
      }

      const { error: markError } = await admin
        .from('coproprietes')
        .update({ resilie_deletion_warned_at: now.toISOString() })
        .eq('id', copro.id)
        .eq('plan', 'resilie');
      if (markError) console.error('[resilie-retention] Erreur marquage avertissement', copro.id, markError.message);
    } catch (err) {
      console.error('[resilie-retention] Erreur inattendue avertissement', copro.id, err);
    }
  }

  // ── 2. Suppressions (J+90, ≥ 30 jours après l'avertissement) ────────────────
  const { resilieBefore, warnedBefore } = deletionCutoffs(now);
  const { data: toDelete, error: deleteQueryError } = await admin
    .from('coproprietes')
    .select('id, nom, syndic_id, resilie_at')
    .eq('plan', 'resilie')
    .not('resilie_at', 'is', null)
    .not('resilie_deletion_warned_at', 'is', null)
    .lte('resilie_at', resilieBefore)
    .lte('resilie_deletion_warned_at', warnedBefore)
    .limit(MAX_DELETIONS_PER_RUN);

  if (deleteQueryError) {
    console.error('[resilie-retention] Erreur lecture suppressions:', deleteQueryError.message);
    return NextResponse.json({ error: deleteQueryError.message }, { status: 500 });
  }

  let deletions = 0;
  const failures: string[] = [];

  for (const copro of (toDelete ?? []) as ResilieCopro[]) {
    const result = await deleteCoproprieteData(admin, copro.id);
    if (result.ok) {
      deletions++;
    } else {
      console.error('[resilie-retention] Échec suppression', copro.id, result.error);
      failures.push(copro.id);
    }
  }

  if (deletions > 0 || failures.length > 0) {
    await pushAdminAlert({
      title: failures.length > 0
        ? `Rétention : ${deletions} copropriété(s) supprimée(s), ${failures.length} échec(s)`
        : `Rétention : ${deletions} copropriété(s) supprimée(s) après résiliation`,
      body: failures.length > 0
        ? `Échec de suppression (nouvelle tentative demain) : ${failures.join(', ')}`
        : 'Données supprimées 90 jours après résiliation.',
      href: '/admin/coproprietes',
      severity: failures.length > 0 ? 'danger' : 'info',
      metadata: { deletions, failures, warningsSent, date: now.toISOString().slice(0, 10) },
    });
  }

  return NextResponse.json({
    ok: true,
    warnings_sent: warningsSent,
    warnings_without_recipient: warningsWithoutRecipient,
    deletions,
    failures: failures.length,
  });
}
