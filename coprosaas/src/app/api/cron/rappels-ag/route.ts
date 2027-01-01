import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { Resend } from 'resend';
import { buildAGReminderEmail, buildAGReminderSubject } from '@/lib/emails/ag-reminders';
import {
  buildMilestoneAGPlanifieeSubject, buildMilestoneAGPlanifieeEmail,
  buildAGConvocationManquanteSubject, buildAGConvocationManquanteEmail,
} from '@/lib/emails/syndic-notifications';
import { pushNotification, pushAdminAlert } from '@/lib/notification-center';
import { trackEmailDelivery } from '@/lib/email-delivery';
import { getSuppressedEmails, normalizeSuppressionEmail } from '@/lib/email-suppression';
import { getCronAuthState } from '@/lib/cron-auth';
import { loadAgContext, type AgContext } from '@/lib/ag-server';
import { retryAgEmail } from '@/lib/ag-emails-send';
import { isSubscribed } from '@/lib/subscription';
import { selectAll } from '@/lib/admin-query';
import { abandonEmailRetries } from '@/lib/email-retry';

const resend = new Resend(process.env.RESEND_API_KEY);
const FROM = `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'noreply@mon-syndic-benevole.fr'}>`;

export const maxDuration = 300;

/** E-mails d'AG relancés : statut encore attendu de l'assemblée et nature de l'envoi. */
const AG_RETRIES: Record<string, { statut: string; kind: 'convocation' | 'pv' | 'annulation' | 'j14' | 'j7' }> = {
  ag_convocation: { statut: 'planifiee', kind: 'convocation' },
  ag_convocation_reminder_j14: { statut: 'planifiee', kind: 'j14' },
  ag_convocation_reminder_j7: { statut: 'planifiee', kind: 'j7' },
  ag_pv: { statut: 'terminee', kind: 'pv' },
  ag_annulation: { statut: 'annulee', kind: 'annulation' },
};

function chunk<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

function addDays(base: Date, days: number): string {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function GET(req: NextRequest) {
  const cronAuth = getCronAuthState(req);
  if (!cronAuth.ok) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }

  const admin = createAdminClient();
  const now = new Date();
  now.setHours(0, 0, 0, 0);

  const today = now.toISOString().slice(0, 10);
  const j14 = addDays(now, 14);
  const j7 = addDays(now, 7);

  let sent = 0;
  let retries = 0;

  const { data: agsJ14 } = await selectAll((from, to) => admin
    .from('assemblees_generales')
    .select('id, copropriete_id, titre, date_ag, lieu, convocation_envoyee_le, convocation_rappel_j14_at, coproprietes!inner(nom, syndic_id, plan)')
    .eq('statut', 'planifiee')
    .in('coproprietes.plan', ['actif', 'essai'])
    .gt('date_ag', j7)
    .lte('date_ag', j14)
    .not('convocation_envoyee_le', 'is', null)
    .is('convocation_rappel_j14_at', null)
    .order('id')
    .range(from, to));

  const { data: agsJ7 } = await selectAll((from, to) => admin
    .from('assemblees_generales')
    .select('id, copropriete_id, titre, date_ag, lieu, convocation_envoyee_le, convocation_rappel_j7_at, coproprietes!inner(nom, syndic_id, plan)')
    .eq('statut', 'planifiee')
    .in('coproprietes.plan', ['actif', 'essai'])
    .gte('date_ag', today)
    .lte('date_ag', j7)
    .not('convocation_envoyee_le', 'is', null)
    .is('convocation_rappel_j7_at', null)
    .order('id')
    .range(from, to));

  const allAgRows = [...agsJ14, ...agsJ7];
  const allCoproIds = [...new Set(allAgRows.map((r) => r.copropriete_id))];

  // Chargement en batch de tous les copropriétaires concernés (évite N+1 requêtes),
  // par lots et paginé : au-delà de 1 000 lignes la réponse serait tronquée en silence.
  const recipientsByCopro = new Map<string, Array<{ id: string; nom: string; prenom: string; email: string; user_id: string | null }>>();
  for (const coproIds of chunk(allCoproIds, 200)) {
    const { data: allRecipients } = await selectAll((from, to) => admin
      .from('coproprietaires')
      .select('id, nom, prenom, email, user_id, copropriete_id')
      .in('copropriete_id', coproIds)
      .not('email', 'is', null)
      .order('id')
      .range(from, to));
    const suppressed = new Set<string>();
    for (const emails of chunk(allRecipients.map((cp) => cp.email as string), 200)) {
      (await getSuppressedEmails(emails)).forEach((email) => suppressed.add(email));
    }
    for (const cp of allRecipients) {
      if (suppressed.has(normalizeSuppressionEmail(cp.email as string))) continue;
      const list = recipientsByCopro.get(cp.copropriete_id) ?? [];
      list.push({ id: cp.id, nom: cp.nom, prenom: cp.prenom, email: cp.email as string, user_id: cp.user_id });
      recipientsByCopro.set(cp.copropriete_id, list);
    }
  }

  for (const row of agsJ14) {
    const copro = Array.isArray(row.coproprietes) ? row.coproprietes[0] : row.coproprietes;
    const recipients = recipientsByCopro.get(row.copropriete_id) ?? [];

    let sentForAg = 0;
    const delivered: string[] = [];
    for (const cp of recipients) {
      const subject = buildAGReminderSubject({
        coproprieteNom: copro?.nom ?? '',
        dateAg: row.date_ag,
        kind: 'j14',
      });

      const html = buildAGReminderEmail({
        prenom: cp.prenom,
        nom: cp.nom,
        coproprieteNom: copro?.nom ?? '',
        agTitre: row.titre,
        dateAg: row.date_ag,
        lieu: row.lieu,
        kind: 'j14',
      });

      const result = await resend.emails.send({ from: FROM, to: cp.email, subject, html });
      if (result.error) {
        await trackEmailDelivery({
          templateKey: 'ag_convocation_reminder_j14',
          status: 'failed',
          recipientEmail: cp.email,
          recipientUserId: cp.user_id,
          coproprieteId: row.copropriete_id,
          agId: row.id,
          subject,
          legalEventType: 'ag_convocation_reminder',
          legalReference: row.id,
          payload: { kind: 'j14' },
          lastError: result.error.message,
        });
        continue;
      }

      await trackEmailDelivery({
        providerMessageId: result.data?.id,
        templateKey: 'ag_convocation_reminder_j14',
        status: 'sent',
        recipientEmail: cp.email,
        recipientUserId: cp.user_id,
        coproprieteId: row.copropriete_id,
        agId: row.id,
        subject,
        legalEventType: 'ag_convocation_reminder',
        legalReference: row.id,
        payload: { kind: 'j14' },
      });

      sentForAg++;
      sent++;
      delivered.push(cp.email);
    }
    await abandonEmailRetries(admin, { agId: row.id, templateKey: 'ag_convocation_reminder_j14', emails: delivered });

    if (sentForAg > 0) {
      await admin.from('assemblees_generales').update({ convocation_rappel_j14_at: new Date().toISOString() }).eq('id', row.id);
      if (copro?.syndic_id) {
        await pushNotification({
          userId: copro.syndic_id,
          coproprieteId: row.copropriete_id,
          type: 'ag',
          severity: 'info',
          title: `[J-14] Rappel convocation envoye`,
          body: `${sentForAg} coproprietaire(s) notif(ie)s`,
          href: '/assemblees',
          actionLabel: 'Ouvrir',
          metadata: { agId: row.id },
        });
      }
    }
  }

  for (const row of agsJ7) {
    const copro = Array.isArray(row.coproprietes) ? row.coproprietes[0] : row.coproprietes;
    const recipients = recipientsByCopro.get(row.copropriete_id) ?? [];

    let sentForAg = 0;
    const delivered: string[] = [];
    for (const cp of recipients) {
      const subject = buildAGReminderSubject({
        coproprieteNom: copro?.nom ?? '',
        dateAg: row.date_ag,
        kind: 'j7',
      });

      const html = buildAGReminderEmail({
        prenom: cp.prenom,
        nom: cp.nom,
        coproprieteNom: copro?.nom ?? '',
        agTitre: row.titre,
        dateAg: row.date_ag,
        lieu: row.lieu,
        kind: 'j7',
      });

      const result = await resend.emails.send({ from: FROM, to: cp.email, subject, html });
      if (result.error) {
        await trackEmailDelivery({
          templateKey: 'ag_convocation_reminder_j7',
          status: 'failed',
          recipientEmail: cp.email,
          recipientUserId: cp.user_id,
          coproprieteId: row.copropriete_id,
          agId: row.id,
          subject,
          legalEventType: 'ag_convocation_reminder',
          legalReference: row.id,
          payload: { kind: 'j7' },
          lastError: result.error.message,
        });
        continue;
      }

      await trackEmailDelivery({
        providerMessageId: result.data?.id,
        templateKey: 'ag_convocation_reminder_j7',
        status: 'sent',
        recipientEmail: cp.email,
        recipientUserId: cp.user_id,
        coproprieteId: row.copropriete_id,
        agId: row.id,
        subject,
        legalEventType: 'ag_convocation_reminder',
        legalReference: row.id,
        payload: { kind: 'j7' },
      });

      sentForAg++;
      sent++;
      delivered.push(cp.email);
    }
    await abandonEmailRetries(admin, { agId: row.id, templateKey: 'ag_convocation_reminder_j7', emails: delivered });

    if (sentForAg > 0) {
      await admin.from('assemblees_generales').update({ convocation_rappel_j7_at: new Date().toISOString() }).eq('id', row.id);
      if (copro?.syndic_id) {
        await pushNotification({
          userId: copro.syndic_id,
          coproprieteId: row.copropriete_id,
          type: 'ag',
          severity: 'warning',
          title: `[J-7] Rappel convocation envoye`,
          body: `${sentForAg} coproprietaire(s) notif(ie)s`,
          href: '/assemblees',
          actionLabel: 'Ouvrir',
          metadata: { agId: row.id },
        });
      }
    }
  }

  const { data: retryRows } = await admin
    .from('email_deliveries')
    .select('id, recipient_email, recipient_user_id, copropriete_id, ag_id, template_key, retry_count, next_retry_at, created_at')
    .eq('status', 'failed')
    .not('next_retry_at', 'is', null)
    .lte('next_retry_at', new Date().toISOString())
    .lt('retry_count', 3)
    .in('template_key', Object.keys(AG_RETRIES))
    .order('next_retry_at')
    .limit(200);

  if ((retryRows?.length ?? 0) >= 200) {
    console.warn('[cron/rappels-ag] Limite de retries atteinte (200) — file partiellement traitée, certains retries reportés au prochain run');
  }

  const retrySuppressed = await getSuppressedEmails((retryRows ?? []).map((r) => r.recipient_email as string));
  const contexts = new Map<string, AgContext | null>();
  const abandon = (id: string) => admin.from('email_deliveries').update({ next_retry_at: null }).eq('id', id);
  const handled = new Set<string>();

  for (const row of retryRows ?? []) {
    const email = normalizeSuppressionEmail(String(row.recipient_email));
    const key = `${row.ag_id}|${row.template_key}|${email}`;
    if (!row.ag_id || retrySuppressed.has(email) || handled.has(key)) {
      await abandon(row.id);
      continue;
    }
    handled.add(key);

    // Déjà reçu depuis cet échec (renvoi manuel ou passage suivant) : rien à relancer.
    const { data: delivered } = await admin
      .from('email_deliveries')
      .select('id')
      .eq('ag_id', row.ag_id)
      .eq('template_key', row.template_key)
      .eq('recipient_email', row.recipient_email)
      .in('status', ['sent', 'delivered', 'opened', 'clicked'])
      .gt('created_at', row.created_at)
      .limit(1);
    if (delivered?.length) {
      await abandon(row.id);
      continue;
    }

    if (!contexts.has(row.ag_id)) {
      try {
        contexts.set(row.ag_id, await loadAgContext(admin, row.ag_id));
      } catch (error) {
        console.error('[cron/rappels-ag] Lecture AG impossible pour un retry:', error);
        continue;
      }
    }
    const context = contexts.get(row.ag_id);
    const membre = context?.membres.find((m) => (m.email
      ? normalizeSuppressionEmail(m.email) === email
      : m.user_id !== null && m.user_id === row.recipient_user_id));

    // Plus rien à envoyer : statut ou date de l'AG dépassés, destinataire retiré, abonnement clos.
    const { statut, kind } = AG_RETRIES[row.template_key as string];
    if (!context || !membre || context.ag.statut !== statut
      || (statut === 'planifiee' && context.ag.date_ag.slice(0, 10) < today)
      || (kind !== 'annulation' && !isSubscribed(context.copro.plan))) {
      await abandon(row.id);
      continue;
    }

    let result;
    if (kind === 'convocation' || kind === 'pv' || kind === 'annulation') {
      result = await retryAgEmail(context, kind, membre, row.recipient_email);
    } else {
      result = await resend.emails.send({
        from: FROM,
        to: row.recipient_email,
        subject: buildAGReminderSubject({ coproprieteNom: context.copro.nom, dateAg: context.ag.date_ag, kind }),
        html: buildAGReminderEmail({
          prenom: '',
          nom: membre.nom,
          coproprieteNom: context.copro.nom,
          agTitre: context.ag.titre,
          dateAg: context.ag.date_ag,
          lieu: context.ag.lieu,
          kind,
        }),
      });
    }

    if (result.error) {
      const count = (row.retry_count ?? 0) + 1;
      const exhausted = count >= 3;
      await admin
        .from('email_deliveries')
        .update({
          retry_count: count,
          retry_last_attempt_at: new Date().toISOString(),
          next_retry_at: exhausted ? null : new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
          last_error: result.error.message,
        })
        .eq('id', row.id);

      if (exhausted) {
        await pushAdminAlert({
          title: 'Retries email epuises',
          body: `${row.recipient_email} (${row.template_key})`,
          href: '/admin/emails',
          severity: 'danger',
          metadata: { deliveryId: row.id, templateKey: row.template_key },
        });
      }
      continue;
    }

    await admin
      .from('email_deliveries')
      .update({
        provider_message_id: result.data?.id ?? null,
        status: 'sent',
        sent_at: new Date().toISOString(),
        retry_count: (row.retry_count ?? 0) + 1,
        retry_last_attempt_at: new Date().toISOString(),
        next_retry_at: null,
        failed_at: null,
        bounced_at: null,
        last_error: null,
      })
      .eq('id', row.id);

    if (row.template_key === 'ag_convocation' && !context.ag.convocation_envoyee_le) {
      await admin.from('assemblees_generales').update({ convocation_envoyee_le: new Date().toISOString() }).eq('id', row.ag_id);
    }
    if (row.template_key === 'ag_pv' && !context.ag.pv_envoye_le) {
      await admin.from('assemblees_generales').update({ pv_envoye_le: new Date().toISOString() }).eq('id', row.ag_id);
    }

    retries++;
  }

  // ── Milestone : première AG planifiée ─────────────────────────────────────
  // Cible : copropriétés dont la première AG vient d'être planifiée
  // (créée dans les 2 derniers jours) — syndic pas encore notifié.
  let milestoneAGSent = 0;
  const yesterday = addDays(now, -1);
  const { data: firstAGCandidates } = await selectAll((from, to) => admin
    .from('assemblees_generales')
    .select('id, copropriete_id, titre, date_ag, coproprietes!inner(nom, syndic_id)')
    .gte('created_at', `${yesterday}T00:00:00.000Z`)
    .in('statut', ['creation', 'planifiee'])
    .order('id')
    .range(from, to));

  for (const ag of firstAGCandidates) {
    const copro = Array.isArray(ag.coproprietes) ? ag.coproprietes[0] : ag.coproprietes;
    if (!copro?.syndic_id) continue;

    // Vérifie si c'est bien la première AG de cette copropriété
    const { count: totalAGs } = await admin
      .from('assemblees_generales')
      .select('id', { count: 'exact', head: true })
      .eq('copropriete_id', ag.copropriete_id)
      .neq('statut', 'annulee');

    if ((totalAGs ?? 0) !== 1) continue;

    // Récupère le profil du syndic
    const { data: profile } = await admin
      .from('profiles')
      .select('email, full_name, prenom')
      .eq('id', copro.syndic_id)
      .maybeSingle();

    if (!profile?.email) continue;

    // Idempotence via user_events
    const { count: alreadySent } = await admin
      .from('user_events')
      .select('id', { count: 'exact', head: true })
      .eq('user_email', profile.email)
      .eq('event_type', 'milestone_premiere_ag_planifiee')
      .eq('copropriete_id', ag.copropriete_id);

    if (alreadySent) continue;

    const syndicPrenom = profile.prenom?.trim() || (profile.full_name ?? '').split(' ')[0] || '';
    const subject = buildMilestoneAGPlanifieeSubject(copro.nom);
    const result = await resend.emails.send({
      from: FROM,
      to: profile.email,
      subject,
      html: buildMilestoneAGPlanifieeEmail({
        syndicPrenom,
        coproprieteNom: copro.nom,
        agTitre: ag.titre,
        dateAg: ag.date_ag,
        agUrl: `${process.env.NEXT_PUBLIC_SITE_URL ?? ''}/assemblees/${ag.id}`,
      }),
    });

    if (!result.error) {
      await admin.from('user_events').insert({
        user_email: profile.email,
        event_type: 'milestone_premiere_ag_planifiee',
        label: `Milestone : première AG planifiée (${ag.titre})`,
        copropriete_id: ag.copropriete_id,
      });
      sent++;
      milestoneAGSent++;
    } else {
      console.error('[cron/rappels-ag] Erreur email milestone AG:', result.error);
    }
  }

  // ── Alerte AG sans convocation ────────────────────────────────────────────
  // AG planifiée dans ≤ 30 jours, créée il y a > 3 jours, sans convocation envoyée.
  let convocationManquanteSent = 0;

  const createdBefore = new Date(now);
  createdBefore.setDate(createdBefore.getDate() - 3);
  const createdBeforeStr = createdBefore.toISOString().slice(0, 10);
  const in30days = addDays(now, 30);

  const { data: agsManquantes } = await selectAll((from, to) => admin
    .from('assemblees_generales')
    .select('id, copropriete_id, titre, date_ag, coproprietes!inner(nom, syndic_id, plan)')
    .eq('statut', 'planifiee')
    .in('coproprietes.plan', ['actif', 'essai'])
    .gt('date_ag', today)
    .lte('date_ag', in30days)
    .is('convocation_envoyee_le', null)
    .is('convocation_recommandee_le', null)
    .lt('created_at', createdBeforeStr)
    .order('id')
    .range(from, to));

  for (const ag of agsManquantes) {
    const copro = Array.isArray(ag.coproprietes) ? ag.coproprietes[0] : ag.coproprietes;
    if (!copro?.syndic_id || !copro?.nom) continue;

    const { data: profile } = await admin
      .from('profiles')
      .select('email, full_name, prenom')
      .eq('id', copro.syndic_id)
      .maybeSingle();

    if (!profile?.email) continue;

    const { count: alreadySentAlert } = await admin
      .from('email_deliveries')
      .select('id', { count: 'exact', head: true })
      .eq('recipient_email', profile.email)
      .eq('template_key', 'ag_convocation_manquante')
      .eq('ag_id', ag.id);

    if ((alreadySentAlert ?? 0) > 0) continue;

    const dateAgFormatted = new Date(ag.date_ag).toLocaleDateString('fr-FR', {
      day: 'numeric', month: 'long', year: 'numeric',
    });
    const syndicPrenom = profile.prenom?.trim() || (profile.full_name ?? '').split(' ')[0] || null;
    const agUrl = `${process.env.NEXT_PUBLIC_SITE_URL ?? ''}/assemblees/${ag.id}`;
    const subject = buildAGConvocationManquanteSubject(copro.nom, ag.titre);

    const result = await resend.emails.send({
      from: FROM,
      to: profile.email,
      subject,
      html: buildAGConvocationManquanteEmail({
        syndicPrenom,
        coproprieteNom: copro.nom,
        agTitre: ag.titre,
        dateAg: dateAgFormatted,
        agUrl,
      }),
    });

    if (!result.error) {
      await trackEmailDelivery({
        providerMessageId: result.data?.id ?? null,
        templateKey: 'ag_convocation_manquante',
        status: 'sent',
        recipientEmail: profile.email,
        coproprieteId: ag.copropriete_id,
        agId: ag.id,
        subject,
      });
      sent++;
      convocationManquanteSent++;
    } else {
      console.error('[cron/rappels-ag] Erreur email convocation manquante:', result.error);
    }
  }

  return NextResponse.json({
    ok: true,
    sent,
    retries,
    milestone_ag: milestoneAGSent,
    convocation_manquante: convocationManquanteSent,
  });
}
