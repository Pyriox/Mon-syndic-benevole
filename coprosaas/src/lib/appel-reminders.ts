// ============================================================
// Rappels quotidiens liés aux appels de fonds (appelés par le cron)
//
//  J-30 : avis initial aux copropriétaires (appels émis non encore envoyés)
//  J-7  : rappel avant échéance aux impayés
//  J+7  : première relance aux impayés
//  J+30 : relance formelle aux impayés
//  J0   : récapitulatif des impayés au syndic
//  + relances au syndic pour les brouillons, et reprise des envois en échec
//
// Seules les copropriétés abonnées sont concernées. Les noms des colonnes
// rappel_j1_at / rappel_j15_at correspondent aux étapes J+7 / J+30.
// ============================================================
import 'server-only';

import { Resend } from 'resend';
import type { createAdminClient } from '@/lib/supabase/admin';
import { buildAppelEmail, buildAppelEmailSubject, type AppelEmailType } from '@/lib/emails/appel-de-fonds';
import {
  buildBrouillonRappelEmail,
  buildBrouillonRappelSubject,
  buildBrouillonEcheanceEmail,
  buildBrouillonEcheanceSubject,
  buildSyndicImpayesRecapEmail,
  buildSyndicImpayesRecapSubject,
  type BrouillonEcheanceType,
} from '@/lib/emails/syndic-notifications';
import { sendAppelEmails, type AppelLigneRow } from '@/lib/appel-emails-send';
import { trackEmailDelivery } from '@/lib/email-delivery';
import { getSuppressedEmails, normalizeSuppressionEmail } from '@/lib/email-suppression';
import { pushAdminAlert } from '@/lib/notification-center';
import { aujourdhuiParis } from '@/lib/exercice';

type Admin = ReturnType<typeof createAdminClient>;

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://www.mon-syndic-benevole.fr';
const resend = new Resend(process.env.RESEND_API_KEY);
const FROM = `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'noreply@mon-syndic-benevole.fr'}>`;

const SUBSCRIBED_PLANS = ['actif', 'essai'];
const ISSUED = ['publie', 'confirme'];
const BATCH_LIMIT = 500;
// La jointure interne écarte les appels entièrement réglés, qui sinon resteraient en tête de file.
const APPEL_SELECT = 'id, copropriete_id, titre, date_echeance, coproprietes!inner(nom, plan), lignes_appels_de_fonds!inner(id)';

interface AppelRow {
  id: string;
  copropriete_id: string;
  titre: string;
  date_echeance: string;
  coproprietes: { nom: string } | null;
}

type SyndicProfileRow = { id: string; email: string | null; full_name: string | null; prenom: string | null };

interface AppelWithSyndicRow extends Omit<AppelRow, 'coproprietes'> {
  coproprietes: { nom: string; profiles: SyndicProfileRow | SyndicProfileRow[] | null } | null;
}

/** Prénom du profil, sinon premier mot du nom complet. */
export function getPrenom(profile: { prenom?: string | null; full_name?: string | null } | null | undefined, fallback = 'Syndic'): string {
  if (!profile) return fallback;
  return profile.prenom?.trim() || (profile.full_name ?? '').split(' ')[0] || fallback;
}

export async function trackCronEmail(params: {
  providerMessageId?: string | null;
  errorMessage?: string | null;
  templateKey: string;
  recipientEmail: string;
  subject: string;
  coproprieteId?: string | null;
  payload?: Record<string, unknown>;
  legalEventType?: string | null;
  legalReference?: string | null;
}): Promise<void> {
  await trackEmailDelivery({
    providerMessageId: params.providerMessageId ?? null,
    templateKey: params.templateKey,
    status: params.errorMessage ? 'failed' : 'sent',
    recipientEmail: params.recipientEmail,
    coproprieteId: params.coproprieteId ?? null,
    subject: params.subject,
    legalEventType: params.legalEventType ?? null,
    legalReference: params.legalReference ?? null,
    payload: params.payload ?? { trigger: 'cron' },
    lastError: params.errorMessage ?? null,
  });
}

/** Date AAAA-MM-JJ décalée de `days` jours. */
function addDays(base: string, days: number): string {
  const d = new Date(`${base}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function sendStep(supabase: Admin, appels: AppelRow[], type: AppelEmailType, fields: string[], markWhenEmpty: boolean): Promise<number> {
  let total = 0;
  for (const appel of appels) {
    try {
      const { sent, failed } = await sendAppelEmails({
        admin: supabase,
        appel,
        coproprieteNom: appel.coproprietes?.nom ?? '',
        type,
        payload: { trigger: 'cron', type },
      });
      total += sent;
      // Personne à contacter (aucune adresse) : on clôt l'étape pour ne pas la retraiter chaque jour.
      if (sent > 0 || (markWhenEmpty && failed === 0)) {
        const now = new Date().toISOString();
        await supabase.from('appels_de_fonds')
          .update(Object.fromEntries(fields.map((field) => [field, now])))
          .eq('id', appel.id);
      }
    } catch (error) {
      console.error(`[cron/rappels-appels] appel ${appel.id} (${type}) :`, error);
    }
  }
  return total;
}

async function sendSyndicImpayesRecap(supabase: Admin, appel: AppelWithSyndicRow): Promise<number> {
  const copro = appel.coproprietes;
  const profile = Array.isArray(copro?.profiles) ? copro.profiles[0] : copro?.profiles;
  let syndicEmail = normalizeSuppressionEmail(profile?.email);

  if (!syndicEmail && profile?.id) {
    const { data: authUser } = await supabase.auth.admin.getUserById(profile.id);
    syndicEmail = normalizeSuppressionEmail(authUser?.user?.email);
  }

  if (!copro || !syndicEmail) return 0;

  const { data: lignes } = await supabase
    .from('lignes_appels_de_fonds')
    .select('montant_du, coproprietaires(nom, prenom)')
    .eq('appel_de_fonds_id', appel.id)
    .eq('paye', false)
    .gt('montant_du', 0);

  const impayes = ((lignes ?? []) as unknown as AppelLigneRow[]).flatMap((ligne) => {
    const cop = Array.isArray(ligne.coproprietaires) ? ligne.coproprietaires[0] : ligne.coproprietaires;
    return cop ? [{ nom: `${cop.prenom} ${cop.nom}`.trim(), montantDu: ligne.montant_du }] : [];
  });

  if (impayes.length === 0) return 0;

  const subject = buildSyndicImpayesRecapSubject(copro.nom, appel.titre, impayes.length);
  const result = await resend.emails.send({
    from: FROM,
    to: syndicEmail,
    subject,
    html: buildSyndicImpayesRecapEmail({
      syndicPrenom: getPrenom(profile),
      coproprieteNom: copro.nom,
      appelTitre: appel.titre,
      dateEcheance: appel.date_echeance,
      appelsUrl: `${SITE_URL}/appels-de-fonds`,
      impayes,
    }),
  });

  await trackCronEmail({
    providerMessageId: result.data?.id,
    errorMessage: result.error?.message,
    templateKey: 'appel_syndic_impayes_j0',
    recipientEmail: syndicEmail,
    subject,
    coproprieteId: appel.copropriete_id,
    legalEventType: 'appel_de_fonds_syndic_impayes_j0',
    legalReference: appel.id,
    payload: {
      trigger: 'cron',
      type: 'syndic_impayes_j0',
      appelId: appel.id,
      unpaidCount: impayes.length,
      totalMontantDu: impayes.reduce((sum, row) => sum + row.montantDu, 0),
    },
  });

  return result.error ? 0 : 1;
}

const RETRY_TYPES: Record<string, AppelEmailType> = {
  appel_avis: 'avis',
  appel_rappel: 'rappel',
  appel_rappel_j1: 'rappel_j1',
  appel_mise_en_demeure: 'mise_en_demeure',
};

async function retryFailedAppelEmails(supabase: Admin): Promise<number> {
  const { data: retryRows } = await supabase
    .from('email_deliveries')
    .select('id, recipient_email, recipient_user_id, copropriete_id, appel_de_fonds_id, template_key, retry_count')
    .eq('status', 'failed')
    .not('next_retry_at', 'is', null)
    .lte('next_retry_at', new Date().toISOString())
    .lt('retry_count', 3)
    .in('template_key', Object.keys(RETRY_TYPES))
    .limit(200);

  const rows = retryRows ?? [];
  if (rows.length === 0) return 0;
  if (rows.length >= 200) {
    console.warn('[cron/rappels-appels] Limite de retries atteinte (200) — certains retries sont reportés au prochain run');
  }

  // Les envois devenus sans objet (payé, annulé, adresse bloquée) quittent la file.
  const abandon = (id: string) => supabase.from('email_deliveries').update({ next_retry_at: null }).eq('id', id);

  const blocked = await getSuppressedEmails(rows.map((row) => row.recipient_email as string));
  const appelIds = [...new Set(rows.map((row) => row.appel_de_fonds_id as string | null).filter((id): id is string => Boolean(id)))];

  const [{ data: appels, error: appelsError }, { data: lignes, error: lignesError }] = await Promise.all([
    supabase
      .from('appels_de_fonds')
      .select('id, copropriete_id, titre, date_echeance, coproprietes!inner(nom, plan)')
      .in('id', appelIds)
      .in('statut', ISSUED)
      .in('coproprietes.plan', SUBSCRIBED_PLANS),
    supabase
      .from('lignes_appels_de_fonds')
      .select('appel_de_fonds_id, montant_du, regularisation_ajustement, coproprietaires(nom, prenom, email, user_id)')
      .in('appel_de_fonds_id', appelIds)
      .eq('paye', false),
  ]);
  if (appelsError || lignesError) {
    console.error('[cron/rappels-appels] reprise impossible :', appelsError?.message ?? lignesError?.message);
    return 0;
  }

  const appelById = new Map((appels ?? []).map((appel) => [appel.id as string, appel as unknown as AppelRow]));
  let retries = 0;

  for (const row of rows) {
    const appel = appelById.get(row.appel_de_fonds_id as string);
    const recipientEmail = normalizeSuppressionEmail(row.recipient_email);
    const ligne = ((lignes ?? []) as unknown as Array<AppelLigneRow & { appel_de_fonds_id: string }>)
      .filter((l) => l.appel_de_fonds_id === row.appel_de_fonds_id)
      .map((l) => ({ ...l, cop: Array.isArray(l.coproprietaires) ? l.coproprietaires[0] : l.coproprietaires }))
      .find((l) => l.cop && (normalizeSuppressionEmail(l.cop.email) === recipientEmail
        || (!l.cop.email && l.cop.user_id && l.cop.user_id === row.recipient_user_id)));

    if (!appel || !ligne?.cop || blocked.has(recipientEmail)) {
      await abandon(row.id);
      continue;
    }

    const type = RETRY_TYPES[row.template_key as string];
    const coproprieteNom = appel.coproprietes?.nom ?? '';
    const result = await resend.emails.send({
      from: FROM,
      to: row.recipient_email,
      subject: buildAppelEmailSubject({ type, coproprieteNom, dateEcheance: appel.date_echeance }),
      html: buildAppelEmail({
        type,
        prenom: ligne.cop.prenom,
        nom: ligne.cop.nom,
        coproprieteNom,
        titre: appel.titre,
        montantDu: ligne.montant_du,
        regularisationAjustement: ligne.regularisation_ajustement ?? 0,
        dateEcheance: appel.date_echeance,
        espaceUrl: ligne.cop.user_id ? `${SITE_URL}/dashboard` : `${SITE_URL}/login`,
      }),
    });

    const now = new Date().toISOString();
    if (result.error) {
      const count = (row.retry_count ?? 0) + 1;
      const exhausted = count >= 3;
      await supabase
        .from('email_deliveries')
        .update({
          retry_count: count,
          retry_last_attempt_at: now,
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

    await supabase
      .from('email_deliveries')
      .update({
        provider_message_id: result.data?.id ?? null,
        status: 'sent',
        sent_at: now,
        retry_count: (row.retry_count ?? 0) + 1,
        retry_last_attempt_at: now,
        next_retry_at: null,
        failed_at: null,
        bounced_at: null,
        last_error: null,
      })
      .eq('id', row.id);
    retries++;
  }

  return retries;
}

type BrouillonRow = {
  id: string;
  copropriete_id: string;
  coproprietes: { nom: string; profiles: { email: string; full_name: string; prenom: string | null } | { email: string; full_name: string; prenom: string | null }[] | null } | null;
};

type BrouillonGroup = { coproprieteNom: string; syndicEmail: string; syndicPrenom: string; ids: string[] };

/** Un seul e-mail par copropriété, listant tous ses brouillons. */
function groupBrouillons(rows: BrouillonRow[]) {
  const groups = new Map<string, BrouillonGroup>();
  for (const brouillon of rows) {
    const copro = brouillon.coproprietes;
    if (!copro) continue;
    const profile = Array.isArray(copro.profiles) ? copro.profiles[0] : copro.profiles;
    if (!profile?.email) continue;

    if (!groups.has(brouillon.copropriete_id)) {
      groups.set(brouillon.copropriete_id, {
        coproprieteNom: copro.nom,
        syndicEmail: profile.email,
        syndicPrenom: getPrenom(profile),
        ids: [],
      });
    }
    groups.get(brouillon.copropriete_id)!.ids.push(brouillon.id);
  }
  return groups;
}

async function sendBrouillonReminders(supabase: Admin, today: Date) {
  const todayStr = aujourdhuiParis(today);
  const dateJ7 = addDays(todayStr, 7);
  const dateJ14 = addDays(todayStr, 14);
  const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const drafts = () => supabase
    .from('appels_de_fonds')
    .select('id, copropriete_id, coproprietes!inner(nom, plan, profiles!coproprietes_syndic_id_fkey(email, full_name, prenom))')
    .eq('statut', 'brouillon')
    .in('coproprietes.plan', SUBSCRIBED_PLANS);

  const [anciens, j14, j7, j1Urgent] = await Promise.all([
    // exclusif avec les brouillons à J-14 et J-7
    drafts().lt('created_at', threeDaysAgo).gt('date_echeance', dateJ14).is('rappel_brouillon_at', null),
    drafts().gt('date_echeance', dateJ7).lte('date_echeance', dateJ14).is('rappel_brouillon_j14_at', null),
    drafts().gte('date_echeance', todayStr).lte('date_echeance', dateJ7).is('rappel_brouillon_j7_at', null),
    drafts().lt('created_at', oneDayAgo).gte('date_echeance', todayStr).lt('date_echeance', dateJ7)
      .is('rappel_brouillon_j7_at', null).is('rappel_brouillon_j1_urgent_at', null),
  ]);

  const groups = {
    anciens: groupBrouillons((anciens.data ?? []) as unknown as BrouillonRow[]),
    j14: groupBrouillons((j14.data ?? []) as unknown as BrouillonRow[]),
    j7: groupBrouillons((j7.data ?? []) as unknown as BrouillonRow[]),
    j1_urgent: groupBrouillons((j1Urgent.data ?? []) as unknown as BrouillonRow[]),
  };
  let sent = 0;

  const send = async (map: Map<string, BrouillonGroup>, type: BrouillonEcheanceType | null) => {
    for (const [coproprieteId, group] of map) {
      const count = group.ids.length;
      const params = {
        syndicPrenom: group.syndicPrenom,
        coproprieteNom: group.coproprieteNom,
        nombreBrouillons: count,
        appelsUrl: `${SITE_URL}/appels-de-fonds`,
      };
      const subject = type
        ? buildBrouillonEcheanceSubject(group.coproprieteNom, count, type)
        : buildBrouillonRappelSubject(group.coproprieteNom, count);
      const result = await resend.emails.send({
        from: FROM,
        to: group.syndicEmail,
        subject,
        html: type ? buildBrouillonEcheanceEmail({ type, ...params }) : buildBrouillonRappelEmail(params),
      });
      await trackCronEmail({
        providerMessageId: result.data?.id,
        errorMessage: result.error?.message,
        templateKey: type ? `appel_brouillon_echeance_${type}` : 'appel_brouillon_rappel',
        recipientEmail: group.syndicEmail,
        subject,
        coproprieteId,
        legalEventType: type ? 'appel_brouillon_echeance' : 'appel_brouillon_rappel',
        legalReference: group.ids.join(','),
        payload: { trigger: 'cron', reminderType: type ?? 'brouillon', appelIds: group.ids },
      });
      if (!result.error) {
        const column = type ? `rappel_brouillon_${type}_at` : 'rappel_brouillon_at';
        await supabase.from('appels_de_fonds').update({ [column]: new Date().toISOString() }).in('id', group.ids);
        sent++;
      }
    }
  };

  await send(groups.anciens, null);
  await send(groups.j14, 'j14');
  await send(groups.j7, 'j7');
  await send(groups.j1_urgent, 'j1_urgent');

  return {
    sent,
    brouillon_groupes: groups.anciens.size,
    brouillon_j14_groupes: groups.j14.size,
    brouillon_j7_groupes: groups.j7.size,
    brouillon_j1_urgent_groupes: groups.j1_urgent.size,
  };
}

export async function runAppelReminders(supabase: Admin, today: Date) {
  const todayStr = aujourdhuiParis(today);
  const dateJ30 = addDays(todayStr, 30);
  const dateJ7 = addDays(todayStr, 7);
  const overdueJ7 = addDays(todayStr, -7);
  const overdueJ30 = addDays(todayStr, -30);
  const overdueJ90 = addDays(todayStr, -90); // borne anti-arriéré

  const issued = (statuts: string[]) => supabase
    .from('appels_de_fonds')
    .select(APPEL_SELECT)
    .in('statut', statuts)
    .eq('lignes_appels_de_fonds.paye', false)
    .in('coproprietes.plan', SUBSCRIBED_PLANS)
    .order('date_echeance', { ascending: true })
    .limit(BATCH_LIMIT);

  const [avis, preEcheance, relanceJ7, relanceJ30, tardifs, syndicJ0] = await Promise.all([
    issued(['publie']).is('emailed_at', null).gte('date_echeance', todayStr).lte('date_echeance', dateJ30),
    // Un appel importé (« confirme ») n'est relancé que si le syndic a envoyé un avis.
    issued(ISSUED).not('emailed_at', 'is', null).gte('date_echeance', todayStr).lte('date_echeance', dateJ7).is('rappel_j7_at', null),
    issued(ISSUED).not('emailed_at', 'is', null).lte('date_echeance', overdueJ7).gt('date_echeance', overdueJ30).is('rappel_j1_at', null),
    issued(ISSUED).not('emailed_at', 'is', null).lte('date_echeance', overdueJ30).gte('date_echeance', overdueJ90).is('rappel_j15_at', null),
    // Émis après l'échéance, avis jamais envoyé.
    issued(['publie']).is('emailed_at', null).lt('date_echeance', todayStr).gte('date_echeance', overdueJ90).is('rappel_j1_at', null),
    supabase
      .from('appels_de_fonds')
      .select('id, copropriete_id, titre, date_echeance, coproprietes!inner(nom, plan, profiles!coproprietes_syndic_id_fkey(id, email, full_name, prenom))')
      .in('statut', ISSUED)
      .in('coproprietes.plan', SUBSCRIBED_PLANS)
      .eq('date_echeance', todayStr)
      .is('rappel_syndic_j0_at', null)
      .limit(BATCH_LIMIT),
  ]);

  for (const { error } of [avis, preEcheance, relanceJ7, relanceJ30, tardifs, syndicJ0]) {
    if (error) console.error('[cron/rappels-appels] lecture des appels :', error.message);
  }
  const rows = (result: { data: unknown }) => (result.data ?? []) as AppelRow[];

  let sent = 0;
  sent += await sendStep(supabase, rows(avis), 'avis', ['emailed_at'], false);
  sent += await sendStep(supabase, rows(preEcheance), 'rappel', ['rappel_j7_at'], true);
  sent += await sendStep(supabase, rows(relanceJ7), 'rappel_j1', ['rappel_j1_at'], true);
  sent += await sendStep(supabase, rows(relanceJ30), 'mise_en_demeure', ['rappel_j15_at'], true);

  const tresTardifs = rows(tardifs).filter((appel) => appel.date_echeance <= overdueJ30);
  const peuTardifs = rows(tardifs).filter((appel) => appel.date_echeance > overdueJ30);
  sent += await sendStep(supabase, peuTardifs, 'rappel_j1', ['emailed_at', 'rappel_j1_at'], false);
  sent += await sendStep(supabase, tresTardifs, 'mise_en_demeure', ['emailed_at', 'rappel_j1_at', 'rappel_j15_at'], false);

  for (const appel of (syndicJ0.data ?? []) as unknown as AppelWithSyndicRow[]) {
    const recap = await sendSyndicImpayesRecap(supabase, appel);
    if (recap > 0) {
      await supabase.from('appels_de_fonds').update({ rappel_syndic_j0_at: new Date().toISOString() }).eq('id', appel.id);
    }
    sent += recap;
  }

  const retries = await retryFailedAppelEmails(supabase);
  const { sent: brouillonsSent, ...brouillons } = await sendBrouillonReminders(supabase, today);

  return {
    sent: sent + brouillonsSent,
    retries,
    stats: {
      avis_appels: avis.data?.length ?? 0,
      j7_appels: preEcheance.data?.length ?? 0,
      j1_appels: relanceJ7.data?.length ?? 0,
      j15_appels: relanceJ30.data?.length ?? 0,
      j0_syndic_appels: syndicJ0.data?.length ?? 0,
      ...brouillons,
    },
  };
}
