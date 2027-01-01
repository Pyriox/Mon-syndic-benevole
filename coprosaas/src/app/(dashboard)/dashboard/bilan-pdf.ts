import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatPdfEuros } from '@/lib/pdf';
import { formatDate, LABELS_CATEGORIE } from '@/lib/utils';
import { syntheseBilan, type BilanExercice } from '@/lib/bilan-exercice';

const STATUTS = { passe: 'Exercice passé', en_cours: 'Exercice en cours', previsionnel: 'Prévisionnel' };
const libelle = (categorie: string) => LABELS_CATEGORIE[categorie] ?? categorie;

export function telechargerBilanPdf(bilan: BilanExercice, coproprieteNom: string) {
  const synthese = syntheseBilan(bilan);
  const doc = new jsPDF();
  doc.setFontSize(15);
  doc.text(`Bilan de l'exercice ${bilan.annee}`, 14, 18);
  doc.setFontSize(10);
  doc.text(`${coproprieteNom} — ${STATUTS[bilan.statut]} — édité le ${formatDate(new Date().toISOString())}`, 14, 25);

  autoTable(doc, {
    startY: 32,
    head: [['', 'Voté', 'Appelé', 'Dépensé']],
    body: [...synthese.lignes, synthese.total].map((l) => [
      l.libelle,
      l.vote === null ? '—' : formatPdfEuros(l.vote),
      formatPdfEuros(l.appele),
      l.depense === null ? 'En réserve' : formatPdfEuros(l.depense),
    ]),
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
  });

  autoTable(doc, {
    head: [['Paiements', 'Montant']],
    body: [
      ['Encaissé', formatPdfEuros(bilan.encaisse)],
      ['Reste à encaisser', formatPdfEuros(bilan.resteAEncaisser)],
    ],
    columnStyles: { 1: { halign: 'right' } },
  });

  if (bilan.comparaison) {
    autoTable(doc, {
      head: [['Catégorie', 'Voté', 'Dépensé', 'Écart']],
      body: bilan.comparaison.map((l) => [
        libelle(l.categorie),
        formatPdfEuros(l.vote),
        formatPdfEuros(l.depense),
        formatPdfEuros(l.vote - l.depense),
      ]),
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
    });
  } else {
    if (bilan.budget.postes.length > 0) {
      autoTable(doc, {
        head: [['Poste voté', 'Montant']],
        body: bilan.budget.postes.map((p) => [p.libelle, formatPdfEuros(p.montant)]),
        columnStyles: { 1: { halign: 'right' } },
      });
    }
    if (bilan.depense.parCategorie.length > 0) {
      autoTable(doc, {
        head: [['Dépenses par catégorie', 'Montant']],
        body: bilan.depense.parCategorie.map((l) => [libelle(l.categorie), formatPdfEuros(l.montant)]),
        columnStyles: { 1: { halign: 'right' } },
      });
    }
  }

  doc.save(`bilan-${bilan.annee}.pdf`);
}
