// ============================================================
// Archivage des documents d'AG et envois aux copropriétaires
// ============================================================
import 'server-only';

import { Resend } from 'resend';
import type { createAdminClient } from '@/lib/supabase/admin';
import { wrapEmail, infoTable, infoRow, alertBanner, ctaButton, h, COLOR, SITE_URL } from '@/lib/emails/base';
import { trackEmailDelivery } from '@/lib/email-delivery';
import { getSuppressedEmails, normalizeSuppressionEmail } from '@/lib/email-suppression';
import { abandonEmailRetries } from '@/lib/email-retry';
import { buildConvocationPdfDisplayName, buildConvocationPdfFileName, buildPvPdfDisplayName, buildPvPdfFileName } from '@/lib/pdf-filenames';
import { buildAgConvocationPdf, buildAgPvPdf } from '@/lib/ag-pdf';
import { formatDate, formatTime, getParisYear } from '@/lib/utils';
import { RAPPEL_CONTESTATION } from '@/lib/ag-votes';
import type { AgContext, AgMembre } from '@/lib/ag-server';

type Admin = ReturnType<typeof createAdminClient>;
export type AgDocumentKind = 'convocation' | 'pv';

const resend = new Resend(process.env.RESEND_API_KEY);
const FROM = `Mon Syndic Bénévole <${process.env.EMAIL_FROM ?? 'noreply@mon-syndic-benevole.fr'}>`;
const CHUNK_SIZE = 10;

export function buildAgDocument(context: AgContext, kind: AgDocumentKind) {
  const params = { coproprieteNom: context.copro.nom, titreAg: context.ag.titre, dateAg: context.ag.date_ag };
  return kind === 'convocation'
    ? { buffer: buildAgConvocationPdf(context), filename: buildConvocationPdfFileName(params), nom: buildConvocationPdfDisplayName(params), type: 'convocation_ag' }
    : { buffer: buildAgPvPdf(context), filename: buildPvPdfFileName(params), nom: buildPvPdfDisplayName(params), type: 'pv_ag' };
}

async function findOrCreateFolder(admin: Admin, syndicId: string, nom: string, parentId: string | null): Promise<string> {
  const base = admin.from('document_dossiers').select('id').eq('syndic_id', syndicId).eq('nom', nom);
  const { data: existing } = await (parentId ? base.eq('parent_id', parentId) : base.is('parent_id', null)).limit(1).maybeSingle();
  if (existing?.id) return existing.id;

  const { data, error } = await admin
    .from('document_dossiers')
    .insert({ nom, syndic_id: syndicId, is_default: false, ...(parentId ? { parent_id: parentId } : {}) })
    .select('id')
    .single();
  if (error || !data) throw new Error(`Dossier « ${nom} » : ${error?.message ?? 'création impossible'}`);
  return data.id;
}

/** Un seul exemplaire par assemblée : le nouveau fichier est en place avant que l'ancien disparaisse. */
export async function archiveAgDocument(admin: Admin, context: AgContext, kind: AgDocumentKind): Promise<void> {
  const { ag, copro } = context;
  const document = buildAgDocument(context, kind);

  const root = await findOrCreateFolder(admin, copro.syndic_id, 'Assemblées Générales', null);
  const year = await findOrCreateFolder(admin, copro.syndic_id, String(getParisYear(ag.date_ag) ?? new Date().getFullYear()), root);
  const dateFr = formatDate(ag.date_ag, { day: 'numeric', month: 'long', year: 'numeric' });
  const dossierId = await findOrCreateFolder(admin, copro.syndic_id, `${ag.titre} — ${dateFr}`, year);

  const path = `${ag.copropriete_id}/${Date.now()}-${document.filename}`;
  const { data: upload, error: uploadError } = await admin.storage
    .from('documents')
    .upload(path, document.buffer, { contentType: 'application/pdf', cacheControl: '3600', upsert: false });
  if (uploadError || !upload) throw new Error(uploadError?.message ?? 'Envoi du fichier impossible');

  const { data: existing } = await admin
    .from('documents')
    .select('id, url')
    .eq('copropriete_id', ag.copropriete_id)
    .eq('dossier_id', dossierId)
    .eq('nom', document.nom);

  const { error } = await admin.from('documents').insert({
    copropriete_id: ag.copropriete_id,
    dossier_id: dossierId,
    nom: document.nom,
    type: document.type,
    url: upload.path,
    taille: document.buffer.byteLength,
    uploaded_by: copro.syndic_id,
  });
  if (error) throw new Error(error.message);

  if (existing?.length) {
    await admin.from('documents').delete().in('id', existing.map((d) => d.id));
    const oldPaths = existing.map((d) => d.url as string).filter(Boolean);
    if (oldPaths.length > 0) await admin.storage.from('documents').remove(oldPaths).catch(() => undefined);
  }
}

export interface AgSendResult {
  sent: number;
  failed: number;
  errors: string[];
  /** Noms des copropriétaires à joindre par un autre moyen. */
  sansEmail: string[];
  bloques: string[];
}

type AgEmailKind = 'convocation' | 'pv' | 'annulation';

const EMAIL_TRACKING: Record<AgEmailKind, { templateKey: string; legalEventType: string }> = {
  convocation: { templateKey: 'ag_convocation', legalEventType: 'convocation_ag' },
  pv: { templateKey: 'ag_pv', legalEventType: 'pv_ag' },
  annulation: { templateKey: 'ag_annulation', legalEventType: 'annulation_ag' },
};

function buildAgEmail(context: AgContext, kind: AgEmailKind, membre: AgMembre) {
  const { ag, copro, resolutions } = context;
  const date = formatDate(ag.date_ag, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const color = kind === 'pv' ? COLOR.green : kind === 'annulation' ? COLOR.red : COLOR.blue;
  const titles: Record<AgEmailKind, string> = {
    convocation: "Convocation à l'assemblée générale",
    pv: "Procès-verbal d'assemblée générale",
    annulation: 'Assemblée générale annulée',
  };
  const intros: Record<AgEmailKind, string> = {
    convocation: "veuillez trouver en pièce jointe la convocation, l'ordre du jour et le formulaire de vote par correspondance.",
    pv: "veuillez trouver en pièce jointe le procès-verbal de l'assemblée générale.",
    annulation: "l'assemblée générale ci-dessous est annulée. La convocation précédente est sans effet.",
  };
  const legal: Record<AgEmailKind, string> = {
    convocation: alertBanner("Cet e-mail ne remplace pas la notification par lettre recommandée (papier ou électronique) prévue par la loi.", COLOR.amber, '#fffbeb'),
    pv: `<p style="margin:16px 0 0;font-size:12px;color:${COLOR.muted};line-height:1.6">${h(RAPPEL_CONTESTATION)} Le délai court à compter de la notification par lettre recommandée.</p>`,
    annulation: '',
  };

  const statuts: Record<string, string> = { approuvee: 'Adoptée', refusee: 'Rejetée', reportee: 'Reportée', en_attente: 'Non votée' };
  const list = kind === 'annulation' ? '' : `
<h2 style="margin:24px 0 8px;font-size:15px;color:${COLOR.text}">${kind === 'pv' ? 'Résultats' : 'Ordre du jour'}</h2>
<ul style="margin:0;padding-left:18px;font-size:13px;color:${COLOR.text};line-height:1.7">
  ${resolutions.map((r) => `<li>${h(r.titre)}${kind === 'pv' ? ` - <strong>${statuts[r.statut] ?? h(r.statut)}</strong>` : ''}</li>`).join('')}
</ul>`;

  const content = `
<h1 style="margin:0 0 4px;font-size:22px;color:${COLOR.text}">${titles[kind]}</h1>
<p style="margin:0 0 20px;font-size:13px;color:${COLOR.muted}">${h(copro.nom)}</p>
<p style="margin:0 0 16px;font-size:14px;color:${COLOR.text};line-height:1.6">Bonjour <strong>${h(membre.nom)}</strong>,<br/>${intros[kind]}</p>
${infoTable(
    infoRow('Objet', h(ag.titre)) +
    infoRow('Date', `${date} à ${formatTime(ag.date_ag)}`) +
    (ag.lieu ? infoRow('Lieu', h(ag.lieu)) : ''),
  )}
${list}
${legal[kind]}
${membre.user_id ? ctaButton('Consulter mes documents', `${SITE_URL}/documents`, color) : ''}`;

  return {
    subject: `${titles[kind]} - ${copro.nom} - ${date}`,
    html: wrapEmail(content, color),
  };
}

/** Envoie à chaque copropriétaire ; la convocation et le PV sont joints en PDF. */
export async function sendAgEmails(
  admin: Admin,
  context: AgContext,
  kind: AgEmailKind,
  { recipients = context.membres }: { recipients?: AgMembre[] } = {},
): Promise<AgSendResult> {
  const resolved = await Promise.all(recipients.map(async (membre) => {
    let email = membre.email?.trim() ?? '';
    if (!email && membre.user_id) {
      const { data } = await admin.auth.admin.getUserById(membre.user_id);
      email = data?.user?.email ?? '';
    }
    return { membre, email };
  }));
  const blocked = await getSuppressedEmails(resolved.map((r) => r.email).filter(Boolean));
  const targets = resolved.filter((r) => r.email && !blocked.has(normalizeSuppressionEmail(r.email)));

  const result: AgSendResult = {
    sent: 0,
    failed: 0,
    errors: [],
    sansEmail: resolved.filter((r) => !r.email).map((r) => r.membre.nom),
    bloques: resolved.filter((r) => r.email && blocked.has(normalizeSuppressionEmail(r.email))).map((r) => r.membre.nom),
  };
  const document = kind === 'annulation' ? null : buildAgDocument(context, kind);
  const { templateKey, legalEventType } = EMAIL_TRACKING[kind];
  const delivered: string[] = [];

  for (let i = 0; i < targets.length; i += CHUNK_SIZE) {
    await Promise.all(targets.slice(i, i + CHUNK_SIZE).map(async ({ membre, email }) => {
      const { subject, html } = buildAgEmail(context, kind, membre);
      const response = await resend.emails.send({
        from: FROM,
        to: email,
        subject,
        html,
        ...(document ? { attachments: [{ filename: document.filename, content: document.buffer }] } : {}),
      });
      if (response.error) {
        result.failed += 1;
        result.errors.push(`${email}: ${response.error.message}`);
      } else {
        result.sent += 1;
        delivered.push(email);
      }
      await trackEmailDelivery({
        providerMessageId: response.data?.id,
        templateKey,
        status: response.error ? 'failed' : 'sent',
        recipientEmail: email,
        recipientUserId: membre.user_id,
        coproprieteId: context.ag.copropriete_id,
        agId: context.ag.id,
        subject,
        legalEventType,
        legalReference: context.ag.id,
        payload: { agTitle: context.ag.titre, dateAg: context.ag.date_ag },
        lastError: response.error?.message ?? null,
      });
    }));
  }

  await abandonEmailRetries(admin, { agId: context.ag.id, templateKey, emails: delivered });

  return result;
}

/** Nouvelle tentative d'un envoi déjà tracé : la ligne de suivi est mise à jour par l'appelant. */
export async function retryAgEmail(context: AgContext, kind: AgEmailKind, membre: AgMembre, to: string) {
  const document = kind === 'annulation' ? null : buildAgDocument(context, kind);
  return resend.emails.send({
    from: FROM,
    to,
    ...buildAgEmail(context, kind, membre),
    ...(document ? { attachments: [{ filename: document.filename, content: document.buffer }] } : {}),
  });
}

export function resumeEnvoi(result: AgSendResult, label: string): string {
  return [
    `${result.sent} ${label} envoyé(s) par e-mail.`,
    result.failed > 0 ? `${result.failed} échec(s).` : '',
    result.sansEmail.length > 0 ? `Sans adresse e-mail, à joindre par courrier : ${result.sansEmail.join(', ')}.` : '',
    result.bloques.length > 0 ? `Adresse bloquée après rejet : ${result.bloques.join(', ')}.` : '',
  ].filter(Boolean).join(' ');
}
