// Vue d'un exercice sur le tableau de bord : un résumé en une phrase, une carte par budget,
// les paiements, puis le détail chiffré à la demande.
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
    return { ton: 'vert', icone: CheckCircle2, titre: `L’année ${annee} est clôturée`, texte: 'Les comptes sont arrêtés.' };
  }

  if (statut === 'previsionnel') {
    return total.vote === null
      ? { ton: 'violet', icone: CalendarClock, titre: `Le budget ${annee} n’est pas encore voté`, texte: 'Préparez l’assemblée générale pour le faire approuver.' }
      : { ton: 'violet', icone: CalendarClock, titre: `Budget ${annee} voté : ${formatEuros(total.vote)}`, texte: 'Les appels de fonds peuvent être préparés.' };
  }

  if (statut === 'passe') {
    if (!avecMouvements(bilan)) {
      return { ton: 'gris', icone: CalendarClock, titre: `Rien d’enregistré en ${annee}`, texte: 'Aucun appel de fonds ni dépense pour cette année.' };
    }
    const suite = 'La régularisation permet de solder l’année.';
    if (ecart > 0) return { ton: 'orange', icone: HandCoins, titre: `${formatEuros(ecart)} à rendre aux copropriétaires`, texte: `Il leur a été demandé plus que ce qui a été dépensé. ${suite}` };
    if (ecart < 0) return { ton: 'rouge', icone: AlertTriangle, titre: `${formatEuros(-ecart)} à réclamer aux copropriétaires`, texte: `Les dépenses dépassent les sommes demandées. ${suite}` };
    return { ton: 'vert', icone: CheckCircle2, titre: `Les comptes ${annee} sont à l’équilibre`, texte: `Les sommes demandées pour les charges et travaux ont été dépensées. ${suite}` };
  }

  const prevu = (budget.charges ?? 0) + budget.travaux;
  if (prevu <= 0) {
    return { ton: 'bleu', icone: Wallet, titre: `${formatEuros(depense.total)} dépensés en ${annee}`, texte: 'Aucun budget voté trouvé pour comparer.' };
  }
  const detail = `${formatEuros(depense.total)} dépensés sur ${formatEuros(prevu)} prévus, hors fonds de travaux.`;
  return depense.total > prevu
    ? { ton: 'rouge', icone: AlertTriangle, titre: `Budget ${annee} dépassé de ${formatEuros(depense.total - prevu)}`, texte: detail }
    : { ton: 'bleu', icone: Wallet, titre: `Il reste ${formatEuros(prevu - depense.total)} de budget pour ${annee}`, texte: detail };
}

function Barre({ libelle: nom, valeur, base, ton }: { libelle: string; valeur: number; base: number; ton: Ton }) {
  const part = base > 0 ? Math.max(0, Math.min(100, Math.round((valeur / base) * 100))) : 0;
  return (
    <div>
      <div className="flex justify-between gap-2 text-sm">
        <span className="text-gray-600">{nom}</span>
        <span className="whitespace-nowrap font-semibold text-gray-900">{formatEuros(valeur)}</span>
      </div>
      <div aria-hidden="true" className={`mt-1 h-2 rounded-full ${TONS[ton].piste}`}>
        <div className={`h-full rounded-full ${TONS[ton].barre}`} style={{ width: `${part}%` }} />
      </div>
    </div>
  );
}

const STYLE_BUDGET: Record<string, { ton: Ton; icone: LucideIcon; aide: string }> = {
  'Charges courantes': { ton: 'bleu', icone: Receipt, aide: 'Les dépenses de tous les jours' },
  Travaux: { ton: 'orange', icone: HardHat, aide: 'Les travaux votés en AG' },
  'Fonds de travaux': { ton: 'violet', icone: PiggyBank, aide: 'L’épargne pour les futurs travaux' },
};

/** Ce qu'il faut retenir d'un budget, sous ses barres. */
function constat(ligne: LigneSynthese, base: number, statut: BilanExercice['statut']) {
  if (ligne.depense === null) {
    return { texte: 'Mis en réserve, ce n’est pas une dépense', classe: 'text-violet-700' };
  }
  const reste = Math.round((base - ligne.depense) * 100) / 100;
  if (reste < 0) return { texte: `Dépassement de ${formatEuros(-reste)}`, classe: 'text-red-700' };
  if (statut === 'previsionnel') return { texte: 'Prévu pour l’année', classe: 'text-gray-600' };
  if (reste === 0) return { texte: 'Budget utilisé en totalité', classe: 'text-emerald-700' };
  return statut === 'passe'
    ? { texte: `${formatEuros(reste)} de moins que prévu`, classe: 'text-emerald-700' }
    : { texte: `Reste ${formatEuros(reste)} à dépenser`, classe: 'text-gray-700' };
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
      <p className="text-xs text-gray-600">{ligne.vote === null ? 'demandés, sans vote enregistré' : 'votés en AG'}</p>
      <div className="mt-3 space-y-2">
        <Barre libelle="Demandé" valeur={ligne.appele} base={base} ton={ton} />
        {ligne.depense !== null && <Barre libelle="Dépensé" valeur={ligne.depense} base={base} ton={ton} />}
      </div>
      <p className={`mt-auto pt-3 text-xs font-semibold ${classe}`}>{texte}</p>
    </div>
  );
}

function Paiements({ bilan }: { bilan: BilanExercice }) {
  const { appele, encaisse, resteAEncaisser: reste } = bilan;
  if (appele.nbAppels === 0 && appele.nbBrouillons === 0) return null;
  const paye = appele.nbAppels > 0 && reste <= 0;
  const ton: Ton = paye ? 'vert' : 'bleu';

  return (
    <Card padding="sm">
      <div className="flex items-center gap-3">
        <span className={`rounded-lg p-2 text-white ${TONS[ton].pastille}`}>
          {paye ? <CheckCircle2 size={18} /> : <HandCoins size={18} />}
        </span>
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-semibold text-gray-900">Paiements des copropriétaires</h4>
          {appele.nbAppels > 0 && (
            <p className="text-sm text-gray-600">
              {paye ? 'Tous les appels sont payés' : `${formatEuros(encaisse)} reçus, ${formatEuros(reste)} à recevoir`}
            </p>
          )}
          {appele.nbAppels > 0 && (
            <div aria-hidden="true" className={`mt-1.5 h-2 rounded-full ${TONS[ton].piste}`}>
              <div
                className={`h-full rounded-full ${TONS[ton].barre}`}
                style={{ width: `${paye ? 100 : Math.round((encaisse / (encaisse + reste)) * 100)}%` }}
              />
            </div>
          )}
          {appele.nbBrouillons > 0 && (
            <p className="mt-1 text-xs text-gray-500">
              {formatEuros(appele.montantBrouillons)} d’appels en brouillon, pas encore demandés.
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}

function LigneEcheance({ echeance, annee }: { echeance: EcheanceVotee; annee: number }) {
  const etats = {
    a_creer: { texte: 'À créer', classe: 'bg-red-100 text-red-800', action: 'Créer l’appel' },
    brouillon: { texte: 'Brouillon', classe: 'bg-yellow-100 text-yellow-800', action: 'Voir' },
    publie: { texte: 'Publié', classe: 'bg-green-100 text-green-800', action: 'Voir' },
  }[echeance.statut];
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-1.5">
      <p className="text-sm font-medium text-gray-800">{formatDate(echeance.date)}</p>
      <div className="flex items-center gap-3">
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${etats.classe}`}>{etats.texte}</span>
        <Link href={`/appels-de-fonds?annee=${annee}${echeance.statut === 'a_creer' ? '&new=1' : ''}`} className={LIEN}>
          {etats.action}
        </Link>
      </div>
    </li>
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
          Fonds de travaux appelé depuis l’origine : {formatEuros(fondsTravauxCumule)}.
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

      <Paiements bilan={bilan} />

      {bilan.echeances.some((e) => e.statut !== 'publie') && (
        <Card padding="sm">
          <h4 className="text-sm font-semibold text-gray-900">Calendrier d’appels voté</h4>
          <ul className="divide-y divide-gray-100">
            {bilan.echeances.map((echeance) => (
              <LigneEcheance key={echeance.date} echeance={echeance} annee={annee} />
            ))}
          </ul>
        </Card>
      )}

      <details className="rounded-xl border border-gray-200 bg-white px-4 py-1">
        <summary className="cursor-pointer py-2 text-sm font-medium text-blue-600">Voir le détail des chiffres</summary>
        <div className="pb-3">
          <Detail bilan={bilan} fondsTravauxCumule={fondsTravauxCumule} />
        </div>
      </details>
    </section>
  );
}
