import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatPdfEuros } from '@/lib/pdf';
import { formatDate, LABELS_CATEGORIE } from '@/lib/utils';
import type { BilanExercice } from '@/lib/bilan-exercice';

const STATUTS = { passe: 'Exercice passé', en_cours: 'Exercice en cours', previsionnel: 'Prévisionnel' };
const libelle = (categorie: string) => LABELS_CATEGORIE[categorie] ?? categorie;
const montant = (valeur: number | null) => (valeur === null ? 'Non voté' : formatPdfEuros(valeur));

export function telechargerBilanPdf(bilan: BilanExercice, coproprieteNom: string) {
  const doc = new jsPDF();
  doc.setFontSize(15);
  doc.text(`Bilan de l'exercice ${bilan.annee}`, 14, 18);
  doc.setFontSize(10);
  doc.text(`${coproprieteNom} — ${STATUTS[bilan.statut]} — édité le ${formatDate(new Date().toISOString())}`, 14, 25);

  autoTable(doc, {
    startY: 32,
    head: [['Synthèse', 'Montant']],
    body: [
      ['Budget voté (charges courantes)', montant(bilan.budget.charges)],
      ['Fonds de travaux voté', montant(bilan.budget.fondsTravaux)],
      ['Travaux votés', formatPdfEuros(bilan.budget.travaux)],
      ['Appelé', formatPdfEuros(bilan.appele.total)],
      ['dont fonds de travaux', formatPdfEuros(bilan.appele.fondsTravaux)],
      ['Encaissé', formatPdfEuros(bilan.encaisse)],
      ['Reste à encaisser', formatPdfEuros(bilan.resteAEncaisser)],
      ['Dépensé', formatPdfEuros(bilan.depense.total)],
      ['Appelé (hors fonds de travaux) moins dépensé', formatPdfEuros(bilan.ecartAppelDepense)],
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
