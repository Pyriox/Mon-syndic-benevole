// ============================================================
// Convocation et procès-verbal d'assemblée générale (PDF)
// Un seul générateur pour le téléchargement, l'e-mail et l'archivage.
// ============================================================
import 'server-only';

import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { addPdfFooters, drawPdfHero, drawPdfInfoCard, drawPdfSectionTitle, ensurePdfSpace, formatPdfEuros, PDF_COLORS } from '@/lib/pdf';
import { formatDate, formatTime, LABELS_CATEGORIE, TYPES_RESOLUTION } from '@/lib/utils';
import { MAJORITE_LABELS, RAPPEL_CONTESTATION, toMajorite, type ResultatVote } from '@/lib/ag-votes';
import type { AgContext, ResolutionRecord } from '@/lib/ag-server';

type Doc = jsPDF & { lastAutoTable: { finalY: number } };

const MARGIN = 14;
const STATUTS: Record<string, string> = {
  approuvee: 'ADOPTÉE', refusee: 'REJETÉE', reportee: 'REPORTÉE', en_attente: 'NON VOTÉE',
};
const PRESENCES: Record<string, string> = {
  present: 'Présent', represente: 'Représenté', correspondance: 'Vote par correspondance', absent: 'Défaillant (absent)',
};

/** Les polices PDF standard ne connaissent pas certains caractères typographiques. */
function t(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/[\u2012-\u2015]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->');
}

const longDate = (value: string) => t(formatDate(value, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
const shortDate = (value: string) => t(formatDate(`${value.slice(0, 10)}T12:00:00Z`, { day: 'numeric', month: 'long', year: 'numeric' }));

function lastY(doc: Doc, gap = 8): number {
  return doc.lastAutoTable.finalY + gap;
}

function paragraph(doc: Doc, text: string, y: number, { size = 9.5, bold = false, gap = 3 } = {}): number {
  const width = doc.internal.pageSize.width - MARGIN * 2;
  doc.setFont('helvetica', bold ? 'bold' : 'normal');
  doc.setFontSize(size);
  doc.setTextColor(30, 30, 30);
  const lines = doc.splitTextToSize(t(text), width) as string[];
  const lineHeight = size * 0.48;
  let current = y;
  for (const line of lines) {
    current = ensurePdfSpace(doc, current, lineHeight);
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(30, 30, 30);
    doc.text(line, MARGIN, current);
    current += lineHeight;
  }
  return current + gap;
}

function table(doc: Doc, startY: number, head: string[] | null, body: (string | number)[][], columnStyles: Record<number, object> = {}): number {
  autoTable(doc, {
    startY,
    head: head ? [head.map(t)] : undefined,
    body: body.map((row) => row.map(t)),
    headStyles: { fillColor: PDF_COLORS.blue, fontSize: 8.5, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: PDF_COLORS.gray },
    styles: { fontSize: 8.5, cellPadding: 2.5, overflow: 'linebreak', valign: 'top' },
    columnStyles,
    margin: { left: MARGIN, right: MARGIN },
  });
  return lastY(doc, 6);
}

function header(doc: Doc, context: AgContext, title: string): number {
  const { ag, copro } = context;
  drawPdfHero(doc, {
    title,
    subtitle: 'Assemblée générale de copropriété',
    accent: PDF_COLORS.blue,
    rightLines: [copro.nom, copro.adresse ?? '', `${copro.code_postal ?? ''} ${copro.ville ?? ''}`.trim()].filter(Boolean).map(t),
  });
  const y = paragraph(doc, ag.titre, 52, { size: 13, bold: true, gap: 2 });
  return drawPdfInfoCard(doc, {
    x: MARGIN,
    y,
    width: doc.internal.pageSize.width - MARGIN * 2,
    items: [
      { label: 'DATE', value: longDate(ag.date_ag) },
      { label: 'HEURE', value: t(formatTime(ag.date_ag)) },
      { label: 'LIEU', value: t(ag.lieu ?? '-') },
    ],
    accent: PDF_COLORS.blue,
  });
}

/** Informations chiffrées d'une résolution (budget, fonds de travaux, travaux, échéances). */
function details(resolution: ResolutionRecord): string[] {
  const lines: string[] = [];
  const postes = resolution.budget_postes ?? [];
  if (resolution.type_resolution === 'calendrier_financement') {
    if (postes.length > 0) lines.push(`Dates d'appel de fonds : ${postes.map((p) => shortDate(p.libelle)).join(', ')}`);
  } else if (postes.length > 0) {
    lines.push(`Budget : ${formatPdfEuros(postes.reduce((sum, p) => sum + p.montant, 0))}`);
    for (const p of postes) {
      const categorie = p.categorie && p.categorie !== 'autre' ? ` [${LABELS_CATEGORIE[p.categorie] ?? p.categorie}]` : '';
      lines.push(`  - ${p.libelle}${categorie} : ${formatPdfEuros(p.montant)}${p.repartition_type === 'groupe' && p.repartition_cible ? ` (${p.repartition_cible})` : ''}`);
    }
  }
  if (resolution.fonds_travaux_montant != null) lines.push(`Cotisation au fonds de travaux : ${formatPdfEuros(resolution.fonds_travaux_montant)}`);
  if (resolution.montant_travaux != null) lines.push(`Montant des travaux : ${formatPdfEuros(resolution.montant_travaux)}`);
  return lines;
}

function footer(doc: Doc, context: AgContext, label: string) {
  addPdfFooters(doc, {
    leftText: t(`${label} - ${context.copro.nom} - ${formatDate(context.ag.date_ag)}`),
    centerText: 'Généré via Mon Syndic Bénévole',
  });
}

export function buildAgConvocationPdf(context: AgContext): Buffer {
  const { ag, copro, resolutions } = context;
  const doc = new jsPDF() as Doc;
  let y = header(doc, context, 'CONVOCATION');

  y = paragraph(doc, 'Madame, Monsieur,', y + 2);
  y = paragraph(doc, `Vous êtes convoqué(e) à l'assemblée générale de la copropriété « ${copro.nom} » qui se tiendra le ${longDate(ag.date_ag)} à ${formatTime(ag.date_ag)}${ag.lieu ? `, ${ag.lieu}` : ''}.`, y);
  y = paragraph(doc, "Vous pouvez participer en personne, vous faire représenter par un mandataire, ou voter par correspondance au moyen du formulaire joint. Le formulaire doit parvenir au syndic trois jours francs au moins avant la réunion.", y);

  y = drawPdfSectionTitle(doc, 'Ordre du jour', y + 2, PDF_COLORS.blue);
  y = table(doc, y, ['N°', 'Projet de résolution', 'Majorité'], resolutions.map((r) => [
    r.numero,
    [r.titre, r.description ?? '', ...details(r)].filter(Boolean).join('\n'),
    MAJORITE_LABELS[toMajorite(r.majorite)],
  ]), { 0: { cellWidth: 10, halign: 'center' }, 2: { cellWidth: 45, fontSize: 7.5 } });

  if (ag.notes) {
    y = drawPdfSectionTitle(doc, 'Observations', ensurePdfSpace(doc, y, 20), PDF_COLORS.indigo);
    y = paragraph(doc, ag.notes, y);
  }
  y = paragraph(doc, "Ce document ne comprend pas les pièces justificatives prévues par l'article 11 du décret du 17 mars 1967 (comptes, budget prévisionnel, devis, projet de contrat de syndic). Lorsque l'ordre du jour les appelle, elles doivent être jointes à la notification de la convocation : si vous ne les avez pas reçues, demandez-les au syndic.", y + 2, { size: 8.5 });
  y = paragraph(doc, 'Le syndic', ensurePdfSpace(doc, y + 6, 20), { bold: true });

  // ── Formulaire de vote par correspondance ──
  doc.addPage();
  y = paragraph(doc, 'FORMULAIRE DE VOTE PAR CORRESPONDANCE', 20, { size: 13, bold: true, gap: 2 });
  y = paragraph(doc, `Article 17-1 A de la loi du 10 juillet 1965 - ${copro.nom} - ${ag.titre} du ${longDate(ag.date_ag)}`, y, { size: 8.5 });
  y = paragraph(doc, 'Nom et prénom : ______________________________________________', y + 4);
  y = paragraph(doc, 'Lot(s) : ______________________      Tantièmes : ______________', y + 4);
  y = paragraph(doc, "Cochez une seule case par résolution. Une case non cochée vaut abstention. Si vous assistez à la réunion ou vous faites représenter, ce formulaire n'est pas pris en compte.", y + 3, { size: 8.5 });
  y = table(doc, y, ['N°', 'Résolution', 'Pour', 'Contre', 'Abstention'], resolutions.map((r) => [r.numero, r.titre, '[   ]', '[   ]', '[   ]']), {
    0: { cellWidth: 10, halign: 'center' },
    2: { cellWidth: 18, halign: 'center' },
    3: { cellWidth: 18, halign: 'center' },
    4: { cellWidth: 24, halign: 'center' },
  });
  paragraph(doc, 'Fait le ______________        Signature :', ensurePdfSpace(doc, y + 6, 30));

  footer(doc, context, 'Convocation');
  return Buffer.from(doc.output('arraybuffer'));
}

function voteLines(resultat: ResultatVote | null, resolution: ResolutionRecord, context: AgContext) {
  if (resultat) return resultat.tours.map((tour) => ({ ...tour, total: resultat.totalVoix }));

  // Résolutions votées avant l'enregistrement du résultat détaillé.
  const votants = context.votes
    .filter((v) => v.resolution_id === resolution.id)
    .map((v) => ({
      id: v.coproprietaire_id,
      nom: context.membres.find((m) => m.id === v.coproprietaire_id)?.nom ?? '?',
      vote: v.vote,
      voix: context.voting.voix[v.coproprietaire_id] ?? 0,
    }));
  const count = (vote: string) => votants.filter((v) => v.vote === vote).length;
  return [{
    majorite: toMajorite(resolution.majorite),
    adopte: resolution.statut === 'approuvee',
    total: context.voting.totalVoix,
    votants,
    decompte: {
      pour: resolution.voix_pour ?? 0,
      contre: resolution.voix_contre ?? 0,
      abstention: resolution.voix_abstention ?? 0,
      nbPour: count('pour'),
      nbContre: count('contre'),
      nbAbstention: count('abstention'),
    },
  }];
}

function designes(context: AgContext, type: string): string {
  return context.resolutions
    .filter((r) => r.type_resolution === type && r.statut === 'approuvee')
    .flatMap((r) => r.designation_resultats ?? [])
    .map((d) => `${d.prenom} ${d.nom}`.trim())
    .join(', ');
}

export function buildAgPvPdf(context: AgContext): Buffer {
  const { ag, resolutions, presences, membres, voting } = context;
  const doc = new jsPDF() as Doc;
  let y = header(doc, context, 'PROCÈS-VERBAL');
  const nom = (id: string | null | undefined) => membres.find((m) => m.id === id)?.nom ?? '-';

  y = drawPdfSectionTitle(doc, 'Bureau de séance', y + 2, PDF_COLORS.indigo);
  y = table(doc, y, null, [
    ['Président de séance', designes(context, 'president_seance') || 'Non désigné'],
    ['Secrétaire', designes(context, 'secretaire_seance') || 'Non désigné'],
    ['Scrutateur(s)', designes(context, 'scrutateurs') || 'Aucun'],
  ], { 0: { cellWidth: 45, fontStyle: 'bold' } });

  y = drawPdfSectionTitle(doc, 'Feuille de présence', ensurePdfSpace(doc, y, 30), PDF_COLORS.blue);
  const voixDe = (statut: string) => presences.filter((p) => p.statut === statut).reduce((sum, p) => sum + (voting.voix[p.coproprietaire_id] ?? 0), 0);
  const resume = ['present', 'represente', 'correspondance', 'absent']
    .map((statut) => `${PRESENCES[statut]} : ${presences.filter((p) => p.statut === statut).length} (${voixDe(statut)} voix)`)
    .join('  |  ');
  y = paragraph(doc, `${resume}  |  Total : ${voting.totalVoix} voix, ${voting.nbMembres} copropriétaires`, y, { size: 8.5 });
  if (presences.length > 0) {
    y = table(doc, y, ['Copropriétaire', 'Voix', 'Situation', 'Mandataire'], presences.map((p) => [
      nom(p.coproprietaire_id),
      voting.voix[p.coproprietaire_id] ?? 0,
      PRESENCES[p.statut] ?? p.statut,
      p.statut === 'represente' ? (p.represente_par_id ? nom(p.represente_par_id) : p.represente_par_nom ?? '-') : '-',
    ]), { 1: { cellWidth: 16, halign: 'right' } });
  }

  if (ag.notes) {
    y = drawPdfSectionTitle(doc, 'Observations', ensurePdfSpace(doc, y, 20), PDF_COLORS.indigo);
    y = paragraph(doc, ag.notes, y);
  }

  y = drawPdfSectionTitle(doc, 'Délibérations', ensurePdfSpace(doc, y, 40), PDF_COLORS.blue);
  for (const r of resolutions) {
    y = ensurePdfSpace(doc, y, 36);
    y = paragraph(doc, `Résolution n° ${r.numero} - ${r.titre} : ${STATUTS[r.statut] ?? r.statut}`, y, { size: 10.5, bold: true, gap: 1 });
    if (r.description) y = paragraph(doc, r.description, y, { size: 8.5, gap: 1 });
    for (const line of details(r)) y = paragraph(doc, line, y, { size: 8.5, gap: 0 });

    const elus = (r.designation_resultats ?? []).map((d) => `${d.prenom} ${d.nom}`.trim()).join(', ');
    if (elus) {
      const type = r.type_resolution ? TYPES_RESOLUTION[r.type_resolution] : null;
      const libelle = r.statut === 'approuvee' ? 'Désigné(s)' : 'Candidature(s)';
      y = paragraph(doc, `${libelle} : ${elus}${type && r.date_fin_mandat ? ` - mandat jusqu'au ${shortDate(r.date_fin_mandat)}` : ''}`, y + 1, { bold: true, gap: 1 });
    }

    if (r.statut === 'reportee') {
      y += 5;
      continue;
    }
    for (const [index, tour] of voteLines(r.resultat, r, context).entries()) {
      const d = tour.decompte;
      const titre = index === 0 ? MAJORITE_LABELS[tour.majorite] : `Second vote immédiat - ${MAJORITE_LABELS[tour.majorite]}`;
      y = paragraph(doc, titre, ensurePdfSpace(doc, y + 1, 26), { size: 8.5, bold: true, gap: 0 });
      y = table(doc, y - 1, ['Sens du vote', 'Copropriétaires', 'Voix'], [
        ['Pour', d.nbPour, `${d.pour} / ${tour.total}`],
        ['Contre', d.nbContre, `${d.contre} / ${tour.total}`],
        ['Abstention', d.nbAbstention, `${d.abstention} / ${tour.total}`],
      ], { 1: { cellWidth: 35, halign: 'right' }, 2: { cellWidth: 40, halign: 'right' } });
      // Article 17 du décret : noms des opposants et des abstentionnistes.
      for (const [sens, libelle] of [['contre', 'Opposants'], ['abstention', 'Abstentionnistes']] as const) {
        const noms = tour.votants.filter((v) => v.vote === sens).map((v) => `${v.nom} (${v.voix} voix)`);
        y = paragraph(doc, `${libelle} : ${noms.length > 0 ? noms.join(', ') : 'aucun'}`, y - 2, { size: 8.5, gap: 2 });
      }
    }
    if (r.resultat?.assimiles) {
      const noms = r.resultat.assimiles.map((v) => `${v.nom} (${v.voix} voix)`).join(', ');
      y = paragraph(doc, `Résolution amendée en séance (article 17-1 A). Votants par correspondance favorables assimilés à des défaillants : ${noms || 'aucun'}.`, ensurePdfSpace(doc, y, 14), { size: 8.5, gap: 2 });
    }
    y += 4;
  }

  const defaillants = presences.filter((p) => p.statut === 'absent').map((p) => nom(p.coproprietaire_id));
  y = paragraph(doc, `Copropriétaires défaillants : ${defaillants.length > 0 ? defaillants.join(', ') : 'aucun'}.`, ensurePdfSpace(doc, y + 2, 14));
  y = paragraph(doc, RAPPEL_CONTESTATION, y + 2, { size: 8.5 });

  y = drawPdfSectionTitle(doc, 'Signatures', ensurePdfSpace(doc, y + 4, 45), PDF_COLORS.blue);
  y = table(doc, y, ['Président de séance', 'Secrétaire', 'Scrutateur(s)'], [['\n\n\n', '\n\n\n', '\n\n\n']]);
  paragraph(doc, `Assemblée du ${longDate(ag.date_ag)}.`, y, { size: 8 });

  footer(doc, context, 'Procès-verbal');
  return Buffer.from(doc.output('arraybuffer'));
}
