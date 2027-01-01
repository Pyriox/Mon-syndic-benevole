// Vue d'un exercice sur le tableau de bord : un résumé en une phrase, une carte par budget,
// les appels de fonds, puis le détail chiffré à la demande.
import Link from 'next/link';
import {
  AlertTriangle, CalendarClock, CheckCircle2, HandCoins, HardHat, PiggyBank, Receipt, Wallet,
  type LucideIcon,
} from 'lucide-react';
import Card from '@/components/ui/Card';
import { getBilanSyndic } from '@/lib/cached-queries';
import { formatDate, formatEuros, LABELS_CATEGORIE } from '@/lib/utils';
import { syntheseBilan, type BilanExercice, type EcheanceVotee, type LigneSynthese } from '@/lib/bilan-exercice';
import ExportBilanButton from './ExportBilanButton';

const libelle = (categorie: string) => LABELS_CATEGORIE[categorie] ?? categorie;

const LIEN = 'inline-flex min-h-8 items-center text-sm font-medium text-blue-600 hover:underline';

const TONS = {
  vert: { fond: 'border-emerald-200 bg-emerald-50', pastille: 'bg-emerald-600', titre: 'text-emerald-900', barre: 'bg-emerald-500', piste: 'bg-emerald-100' },
  bleu: { fond: 'border-blue-200 bg-blue-50', pastille: 'bg-blue-600', titre: 'text-blue-900', barre: 'bg-blue-500', piste: 'bg-blue-100' },
  violet: { fond: 'border-violet-200 bg-violet-50', pastille: 'bg-violet-600', titre: 'text-violet-900', barre: 'bg-violet-500', piste: 'bg-violet-100' },
  orange: { fond: 'border-orange-200 bg-orange-50', pastille: 'bg-orange-500', titre: 'text-orange-900', barre: 'bg-orange-500', piste: 'bg-orange-100' },
  rouge: { fond: 'border-red-200 bg-red-50', pastille: 'bg-red-600', titre: 'text-red-900', barre: 'bg-red-500', piste: 'bg-red-100' },
  gris: { fond: 'border-gray-200 bg-gray-50', pastille: 'bg-gray-500', titre: 'text-gray-900', barre: 'bg-gray-400', piste: 'bg-gray-200' },
};
type Ton = keyof typeof TONS;

const avecMouvements = (bilan: BilanExercice) => bilan.appele.nbAppels > 0 || bilan.depense.nb > 0;

function badgeExercice(bilan: BilanExercice, regularisationCloturee: boolean) {
  if (regularisationCloturee) return { texte: 'Clôturé', classe: 'bg-gray-100 text-gray-700' };
  if (bilan.statut === 'passe') {
    // Rien à régulariser sur une année sans appel ni dépense.
    return avecMouvements(bilan)
      ? { texte: 'À régulariser', classe: 'bg-amber-100 text-amber-800' }
      : { texte: 'Passé', classe: 'bg-gray-100 text-gray-700' };
  }
  if (bilan.statut === 'en_cours') return { texte: 'En cours', classe: 'bg-blue-100 text-blue-800' };
  return { texte: 'Prévisionnel', classe: 'bg-violet-100 text-violet-800' };
}

/** La réponse à « où en est-on ? », en une phrase. */
function resumeExercice(bilan: BilanExercice, cloture: boolean): { ton: Ton; icone: LucideIcon; titre: string; texte: string } {
  const { annee, statut, budget, depense, ecartAppelDepense: ecart } = bilan;
  const { total } = syntheseBilan(bilan);

  if (cloture) {
    return { ton: 'vert', icone: CheckCircle2, titre: `Exercice ${annee} clôturé`, texte: 'Les comptes sont arrêtés.' };
  }

  if (statut === 'previsionnel') {
    return total.vote === null
      ? { ton: 'violet', icone: CalendarClock, titre: `Budget ${annee} non voté`, texte: 'À inscrire à l’ordre du jour de la prochaine assemblée générale.' }
      : { ton: 'violet', icone: CalendarClock, titre: `Budget ${annee} voté : ${formatEuros(total.vote)}`, texte: 'Les appels de fonds peuvent être préparés.' };
  }

  if (statut === 'passe') {
    if (!avecMouvements(bilan)) {
      return { ton: 'gris', icone: CalendarClock, titre: `Aucun mouvement sur l’exercice ${annee}`, texte: 'Ni appel de fonds ni dépense enregistrés.' };
    }
    const suite = 'La régularisation permet de solder l’exercice.';
    if (ecart > 0) return { ton: 'orange', icone: HandCoins, titre: `Trop-perçu de ${formatEuros(ecart)} à régulariser`, texte: `Les appels de fonds dépassent les dépenses. ${suite}` };
    if (ecart < 0) return { ton: 'rouge', icone: AlertTriangle, titre: `Insuffisance de ${formatEuros(-ecart)} à régulariser`, texte: `Les dépenses dépassent les appels de fonds. ${suite}` };
    return { ton: 'vert', icone: CheckCircle2, titre: `Exercice ${annee} à l’équilibre`, texte: `Les dépenses correspondent aux appels de fonds. ${suite}` };
  }

  const prevu = (budget.charges ?? 0) + budget.travaux;
  if (prevu <= 0) {
    return { ton: 'bleu', icone: Wallet, titre: `Dépenses ${annee} : ${formatEuros(depense.total)}`, texte: 'Aucun budget voté à rapprocher.' };
  }
  const detail = `Dépenses : ${formatEuros(depense.total)} sur ${formatEuros(prevu)} votés (${pourcentage(depense.total, prevu)} %), hors fonds de travaux.`;
  return depense.total > prevu
    ? { ton: 'rouge', icone: AlertTriangle, titre: `Budget ${annee} dépassé de ${formatEuros(depense.total - prevu)}`, texte: detail }
    : { ton: 'bleu', icone: Wallet, titre: `Budget ${annee} disponible : ${formatEuros(prevu - depense.total)}`, texte: detail };
}

const pourcentage = (valeur: number, base: number) => (base > 0 ? Math.round((valeur / base) * 100) : 0);

function Barre({ libelle: nom, valeur, base, ton }: { libelle: string; valeur: number; base: number; ton: Ton }) {
  const part = pourcentage(valeur, base);
  return (
    <div>
      <div className="flex justify-between gap-2 text-sm">
        <span className="text-gray-600">{nom}</span>
        <span className="whitespace-nowrap">
          <span className="font-semibold text-gray-900">{formatEuros(valeur)}</span>
          {base > 0 && <span className="text-xs text-gray-500"> · {part} %</span>}
        </span>
      </div>
      <div aria-hidden="true" className={`mt-1 h-2 rounded-full ${TONS[ton].piste}`}>
        <div className={`h-full rounded-full ${TONS[ton].barre}`} style={{ width: `${Math.max(0, Math.min(100, part))}%` }} />
      </div>
    </div>
  );
}

const STYLE_BUDGET: Record<string, { ton: Ton; icone: LucideIcon; aide: string }> = {
  'Charges courantes': { ton: 'bleu', icone: Receipt, aide: 'Budget prévisionnel' },
  Travaux: { ton: 'orange', icone: HardHat, aide: 'Travaux votés en AG' },
  'Fonds de travaux': { ton: 'violet', icone: PiggyBank, aide: 'Cotisation légale (loi ALUR)' },
};

/** Ce qu'il faut retenir d'un budget, sous ses barres. */
function constat(ligne: LigneSynthese, base: number, statut: BilanExercice['statut']) {
  if (ligne.depense === null) {
    return { texte: 'Conservé en réserve, hors dépenses', classe: 'text-violet-700' };
  }
  const reste = Math.round((base - ligne.depense) * 100) / 100;
  if (reste < 0) return { texte: `Dépassement de ${formatEuros(-reste)}`, classe: 'text-red-700' };
  if (statut === 'previsionnel') return { texte: 'Budget de l’exercice à venir', classe: 'text-gray-600' };
  if (reste === 0) return { texte: 'Budget consommé en totalité', classe: 'text-emerald-700' };
  return statut === 'passe'
    ? { texte: `Économie de ${formatEuros(reste)} sur le budget`, classe: 'text-emerald-700' }
    : { texte: `Disponible : ${formatEuros(reste)}`, classe: 'text-gray-700' };
}

function CarteBudget({ ligne, statut }: { ligne: LigneSynthese; statut: BilanExercice['statut'] }) {
  const { ton, icone: Icone, aide } = STYLE_BUDGET[ligne.libelle];
  const base = ligne.vote ?? ligne.appele;
  const { texte, classe } = constat(ligne, base, statut);

  return (
    <div className={`flex flex-col rounded-xl border p-4 ${TONS[ton].fond}`}>
      <div className="flex items-center gap-3">
        <span className={`rounded-lg p-2 text-white ${TONS[ton].pastille}`}><Icone size={18} /></span>
        <div className="min-w-0">
          <h4 className={`text-sm font-semibold ${TONS[ton].titre}`}>{ligne.libelle}</h4>
          <p className="text-xs text-gray-600">{aide}</p>
        </div>
      </div>
      <p className="mt-3 text-2xl font-bold text-gray-900">{formatEuros(base)}</p>
      <p className="text-xs text-gray-600">{ligne.vote === null ? 'Appelé, sans budget voté enregistré' : 'Budget voté'}</p>
      <div className="mt-3 space-y-2">
        <Barre libelle="Appelé" valeur={ligne.appele} base={base} ton={ton} />
        {ligne.depense !== null && <Barre libelle="Dépensé" valeur={ligne.depense} base={base} ton={ton} />}
      </div>
      <p className={`mt-auto pt-3 text-xs font-semibold ${classe}`}>{texte}</p>
    </div>
  );
}

const ETATS_ECHEANCE = {
  a_creer: { texte: 'À créer', classe: 'bg-red-100 text-red-800', action: 'Créer l’appel' },
  brouillon: { texte: 'Brouillon', classe: 'bg-yellow-100 text-yellow-800', action: 'Voir' },
  publie: { texte: 'Publié', classe: 'bg-green-100 text-green-800', action: 'Voir' },
};

function LigneEcheance({ echeance, annee }: { echeance: EcheanceVotee; annee: number }) {
  const etat = ETATS_ECHEANCE[echeance.statut];
  return (
    <li className="grid grid-cols-[1fr_auto_5.5rem] items-center gap-x-3 py-1.5 sm:grid-cols-[1fr_auto_5.5rem_6rem]">
      <p className="text-sm text-gray-800">Échéance du {formatDate(echeance.date)}</p>
      <p className="text-right text-sm font-semibold text-gray-900">
        {echeance.montant === null ? '—' : formatEuros(echeance.montant)}
      </p>
      <span className={`justify-self-start rounded-full px-2 py-0.5 text-xs font-semibold ${etat.classe}`}>{etat.texte}</span>
      <Link
        href={`/appels-de-fonds?annee=${annee}${echeance.statut === 'a_creer' ? '&new=1' : ''}`}
        className={`${LIEN} col-span-3 justify-self-end sm:col-span-1`}
      >
        {etat.action}
      </Link>
    </li>
  );
}

/** Encaissements et échéancier voté, réunis pour ne montrer chaque montant qu'une fois. */
function AppelsDeFonds({ bilan }: { bilan: BilanExercice }) {
  const { annee, appele, encaisse, resteAEncaisser: reste, echeances } = bilan;
  if (appele.nbAppels === 0 && appele.nbBrouillons === 0 && echeances.length === 0) return null;
  const paye = appele.nbAppels > 0 && reste <= 0;
  const ton: Ton = paye ? 'vert' : 'bleu';
  // Brouillons absents de l'échéancier ci-dessous.
  const autresBrouillons = Math.round((appele.montantBrouillons
    - echeances.reduce((s, e) => s + (e.statut === 'brouillon' ? e.montant ?? 0 : 0), 0)) * 100) / 100;

  return (
    <Card padding="sm">
      <div className="flex items-start gap-3">
        <span className={`rounded-lg p-2 text-white ${TONS[ton].pastille}`}>
          {paye ? <CheckCircle2 size={18} /> : <HandCoins size={18} />}
        </span>
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-semibold text-gray-900">Appels de fonds et encaissements</h4>
          {appele.nbAppels > 0 ? (
            <>
              <p className="text-sm text-gray-600">
                {paye
                  ? 'Tous les appels publiés sont réglés'
                  : `Encaissé : ${formatEuros(encaisse)} · Reste à encaisser : ${formatEuros(reste)}`}
              </p>
              <div aria-hidden="true" className={`mt-1.5 h-2 rounded-full ${TONS[ton].piste}`}>
                <div
                  className={`h-full rounded-full ${TONS[ton].barre}`}
                  style={{ width: `${paye ? 100 : pourcentage(encaisse, encaisse + reste)}%` }}
                />
              </div>
            </>
          ) : (
            <p className="text-sm text-gray-600">Aucun appel publié pour le moment.</p>
          )}
        </div>
      </div>
      {echeances.length > 0 && (
        <ul className="mt-3 divide-y divide-gray-100 border-t border-gray-100">
          {echeances.map((echeance) => (
            <LigneEcheance key={echeance.date} echeance={echeance} annee={annee} />
          ))}
        </ul>
      )}
      {autresBrouillons > 0 && (
        <p className="mt-2 text-xs text-gray-500">
          {echeances.length > 0 ? 'Autres appels' : 'Appels'} en brouillon, non publiés : {formatEuros(autresBrouillons)}.
        </p>
      )}
    </Card>
  );
}

function TableauSynthese({ bilan }: { bilan: BilanExercice }) {
  const { lignes, total } = syntheseBilan(bilan);
  const cellule = 'py-2 pl-2 text-right whitespace-nowrap';
  const montant = (valeur: number | null) => (valeur === null ? '—' : formatEuros(valeur));

  return (
    <table className="w-full text-xs sm:text-sm">
      <thead>
        <tr className="border-b border-gray-200 text-gray-500">
          <th scope="col" className="py-2 text-left font-medium"><span className="sr-only">Poste</span></th>
          <th scope="col" className={`${cellule} font-medium`}>Voté</th>
          <th scope="col" className={`${cellule} font-medium`}>Appelé</th>
          <th scope="col" className={`${cellule} font-medium`}>Dépensé</th>
        </tr>
      </thead>
      <tbody>
        {lignes.map((ligne) => (
          <tr key={ligne.libelle} className="border-b border-gray-100">
            <th scope="row" className="py-2 text-left font-normal text-gray-800">{ligne.libelle}</th>
            <td className={`${cellule} text-gray-700`}>{montant(ligne.vote)}</td>
            <td className={`${cellule} text-gray-700`}>{montant(ligne.appele)}</td>
            <td className={`${cellule} text-gray-700`}>{ligne.depense === null ? 'En réserve' : montant(ligne.depense)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="font-semibold text-gray-900">
          <th scope="row" className="pt-2 text-left">{total.libelle}</th>
          <td className={`${cellule} pb-0`}>{montant(total.vote)}</td>
          <td className={`${cellule} pb-0`}>{montant(total.appele)}</td>
          <td className={`${cellule} pb-0`}>{montant(total.depense)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

function Detail({ bilan, fondsTravauxCumule }: { bilan: BilanExercice; fondsTravauxCumule: number }) {
  const { budget, depense, comparaison, annee } = bilan;
  return (
    <div className="space-y-5 pt-3">
      <TableauSynthese bilan={bilan} />

      {comparaison ? (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Par catégorie</p>
          <table className="w-full text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-gray-500">
                <th scope="col" className="py-2 text-left font-medium">Catégorie</th>
                <th scope="col" className="py-2 pl-2 text-right font-medium">Voté</th>
                <th scope="col" className="py-2 pl-2 text-right font-medium">Dépensé</th>
                <th scope="col" className="py-2 pl-2 text-right font-medium">Écart</th>
              </tr>
            </thead>
            <tbody>
              {comparaison.map((ligne) => {
                const reste = ligne.vote - ligne.depense;
                return (
                  <tr key={ligne.categorie} className="border-b border-gray-100">
                    <th scope="row" className="py-2 text-left font-normal text-gray-800">{libelle(ligne.categorie)}</th>
                    <td className="py-2 pl-2 text-right text-gray-700">{formatEuros(ligne.vote)}</td>
                    <td className="py-2 pl-2 text-right text-gray-700">{formatEuros(ligne.depense)}</td>
                    <td className={`py-2 pl-2 text-right font-semibold ${reste < 0 ? 'text-red-600' : 'text-green-700'}`}>
                      {formatEuros(reste)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : budget.postes.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Postes de charges votés</p>
          <ul className="divide-y divide-gray-100">
            {budget.postes.map((poste, index) => (
              <li key={`${poste.libelle}-${index}`} className="flex justify-between gap-3 py-1.5 text-sm">
                <span className="min-w-0 break-words text-gray-700">{poste.libelle}</span>
                <span className="shrink-0 text-gray-900">{formatEuros(poste.montant)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {depense.recentes.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Dernières dépenses</p>
          <ul className="divide-y divide-gray-100">
            {depense.recentes.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 py-1.5">
                <div className="min-w-0">
                  <p className="break-words text-sm text-gray-800">{d.titre}</p>
                  <p className="text-xs text-gray-500">{libelle(d.categorie)} · {formatDate(d.date_depense)}</p>
                </div>
                <span className="shrink-0 text-sm text-gray-900">{formatEuros(d.montant)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {fondsTravauxCumule > 0 && (
        <p className="text-xs text-gray-500">
          Cumul du fonds de travaux appelé : {formatEuros(fondsTravauxCumule)}.
        </p>
      )}

      <nav aria-label={`Pages de l’exercice ${annee}`} className="flex flex-wrap gap-x-5">
        <Link href={`/appels-de-fonds?annee=${annee}`} className={LIEN}>Appels de fonds {annee}</Link>
        <Link href={`/depenses?annee=${annee}`} className={LIEN}>Dépenses {annee}</Link>
        <Link href={`/assemblees?annee=${annee}`} className={LIEN}>Assemblées {annee}</Link>
      </nav>
    </div>
  );
}

export async function SyndicBilanExercice({
  coproId,
  coproprieteNom,
  annee,
}: {
  coproId: string;
  coproprieteNom: string;
  annee: number;
}) {
  const { bilan, regularisationCloturee, fondsTravauxCumule } = await getBilanSyndic(coproId, annee);
  const badge = badgeExercice(bilan, regularisationCloturee);
  const resume = resumeExercice(bilan, regularisationCloturee);
  const IconeResume = resume.icone;
  const { lignes } = syntheseBilan(bilan);
  // Une carte entièrement à zéro n'apprend rien.
  const cartes = lignes.filter((l) => Boolean(l.vote || l.appele || l.depense));
  const colonnes = cartes.length >= 3 ? 'md:grid-cols-3' : cartes.length === 2 ? 'md:grid-cols-2' : '';

  return (
    <section aria-label={`Exercice ${annee}`} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-semibold text-gray-900">Exercice {annee}</h3>
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${badge.classe}`}>{badge.texte}</span>
        </div>
        <ExportBilanButton bilan={bilan} coproprieteNom={coproprieteNom} />
      </div>

      <div className={`flex items-start gap-3 rounded-xl border p-4 ${TONS[resume.ton].fond}`}>
        <span className={`rounded-full p-2 text-white ${TONS[resume.ton].pastille}`}><IconeResume size={22} /></span>
        <div className="min-w-0">
          <p className={`text-lg font-bold ${TONS[resume.ton].titre}`}>{resume.titre}</p>
          <p className="text-sm text-gray-700">{resume.texte}</p>
          {bilan.statut === 'passe' && !regularisationCloturee && avecMouvements(bilan) && (
            <Link href={`/regularisation?annee=${annee}`} className={LIEN}>Préparer la régularisation →</Link>
          )}
          {bilan.statut === 'previsionnel' && lignes.every((l) => !l.vote) && (
            <Link href="/assemblees" className={LIEN}>Préparer l’assemblée générale →</Link>
          )}
        </div>
      </div>

      {cartes.length > 0 && (
        <div className={`grid grid-cols-1 gap-3 ${colonnes}`}>
          {cartes.map((ligne) => <CarteBudget key={ligne.libelle} ligne={ligne} statut={bilan.statut} />)}
        </div>
      )}

      <AppelsDeFonds bilan={bilan} />

      <details className="rounded-xl border border-gray-200 bg-white px-4 py-1">
        <summary className="cursor-pointer py-2 text-sm font-medium text-blue-600">Détail de l’exercice</summary>
        <div className="pb-3">
          <Detail bilan={bilan} fondsTravauxCumule={fondsTravauxCumule} />
        </div>
      </details>
    </section>
  );
}
