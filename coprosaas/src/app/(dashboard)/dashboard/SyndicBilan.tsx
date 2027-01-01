// Vue d'un exercice sur le tableau de bord : un seul tableau voté / appelé / dépensé.
import Link from 'next/link';
import Card from '@/components/ui/Card';
import { getBilanSyndic } from '@/lib/cached-queries';
import { formatDate, formatEuros, LABELS_CATEGORIE } from '@/lib/utils';
import { syntheseBilan, type BilanExercice, type EcheanceVotee } from '@/lib/bilan-exercice';
import ExportBilanButton from './ExportBilanButton';

const libelle = (categorie: string) => LABELS_CATEGORIE[categorie] ?? categorie;

const LIEN = 'inline-flex min-h-8 items-center text-sm font-medium text-blue-600 hover:underline';

function badgeExercice(bilan: BilanExercice, regularisationCloturee: boolean) {
  if (regularisationCloturee) return { texte: 'Clôturé', classe: 'bg-gray-100 text-gray-700' };
  if (bilan.statut === 'passe') return { texte: 'Passé — non clôturé', classe: 'bg-amber-100 text-amber-800' };
  if (bilan.statut === 'en_cours') return { texte: 'En cours', classe: 'bg-blue-100 text-blue-800' };
  return { texte: 'Prévisionnel', classe: 'bg-violet-100 text-violet-800' };
}

function TableauSynthese({ bilan }: { bilan: BilanExercice }) {
  const { lignes, total } = syntheseBilan(bilan);
  // Avant le début de l'exercice, seules les colonnes alimentées sont utiles.
  const avecRealise = bilan.statut !== 'previsionnel' || total.appele > 0 || bilan.depense.nb > 0;
  const cellule = 'py-2 pl-2 text-right whitespace-nowrap';
  const montant = (valeur: number | null) => (valeur === null ? '—' : formatEuros(valeur));

  return (
    <table className="w-full text-xs sm:text-sm">
      <thead>
        <tr className="border-b border-gray-200 text-gray-500">
          <th scope="col" className="py-2 text-left font-medium"><span className="sr-only">Poste</span></th>
          <th scope="col" className={`${cellule} font-medium`}>Voté</th>
          {avecRealise && <th scope="col" className={`${cellule} font-medium`}>Appelé</th>}
          {avecRealise && <th scope="col" className={`${cellule} font-medium`}>Dépensé</th>}
        </tr>
      </thead>
      <tbody>
        {lignes.map((ligne) => (
          <tr key={ligne.libelle} className="border-b border-gray-100">
            <th scope="row" className="py-2 text-left font-normal text-gray-800">{ligne.libelle}</th>
            <td className={`${cellule} text-gray-700`}>{montant(ligne.vote)}</td>
            {avecRealise && <td className={`${cellule} text-gray-700`}>{montant(ligne.appele)}</td>}
            {avecRealise && (
              <td className={`${cellule} ${ligne.depense === null ? 'text-gray-500' : 'text-gray-700'}`}>
                {ligne.depense === null ? 'En réserve' : montant(ligne.depense)}
              </td>
            )}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="font-semibold text-gray-900">
          <th scope="row" className="pt-2 text-left">{total.libelle}</th>
          <td className={`${cellule} pb-0`}>{montant(total.vote)}</td>
          {avecRealise && <td className={`${cellule} pb-0`}>{montant(total.appele)}</td>}
          {avecRealise && <td className={`${cellule} pb-0`}>{montant(total.depense)}</td>}
        </tr>
      </tfoot>
    </table>
  );
}

/** Une phrase qui explique le résultat d'un exercice terminé. */
function conclusion(bilan: BilanExercice) {
  const ecart = bilan.ecartAppelDepense;
  const reserve = bilan.appele.fondsTravaux > 0
    ? ` Les ${formatEuros(bilan.appele.fondsTravaux)} du fonds de travaux restent en réserve.`
    : '';
  if (ecart > 0) return `${formatEuros(ecart)} appelés en plus des dépenses : à rendre lors de la régularisation.${reserve}`;
  if (ecart < 0) return `${formatEuros(-ecart)} de dépenses non couvertes : à réclamer lors de la régularisation.${reserve}`;
  return `Charges et travaux à l’équilibre.${reserve}`;
}

function paiements(bilan: BilanExercice) {
  if (bilan.appele.nbAppels === 0) return null;
  return bilan.resteAEncaisser > 0
    ? `Reste à encaisser : ${formatEuros(bilan.resteAEncaisser)}.`
    : 'Tous les appels sont payés.';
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

function Detail({ bilan, fondsTravauxCumule }: { bilan: BilanExercice; fondsTravauxCumule: number }) {
  const { budget, depense, comparaison, annee } = bilan;
  return (
    <div className="space-y-5 pt-3">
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
  const voteAbsent = syntheseBilan(bilan).total.vote === null;
  const resume = [bilan.statut === 'passe' ? conclusion(bilan) : null, paiements(bilan)].filter(Boolean);

  return (
    <section aria-label={`Exercice ${annee}`} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-semibold text-gray-900">Exercice {annee}</h3>
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${badge.classe}`}>{badge.texte}</span>
        </div>
        <ExportBilanButton bilan={bilan} coproprieteNom={coproprieteNom} />
      </div>

      <Card>
        {bilan.statut === 'previsionnel' && voteAbsent && bilan.appele.total === 0 ? (
          <>
            <p className="text-sm text-gray-700">Le budget {annee} n’a pas encore été voté.</p>
            <Link href="/assemblees" className={LIEN}>Préparer l’assemblée générale →</Link>
          </>
        ) : (
          <>
            <TableauSynthese bilan={bilan} />
            {resume.length > 0 && <p className="mt-3 text-sm text-gray-700">{resume.join(' ')}</p>}
            {bilan.appele.nbBrouillons > 0 && (
              <p className="mt-1 text-xs text-gray-500">
                Non compris : {formatEuros(bilan.appele.montantBrouillons)} d’appels en brouillon.
              </p>
            )}
            {bilan.statut === 'passe' && !regularisationCloturee && (
              <Link href={`/regularisation?annee=${annee}`} className={LIEN}>Préparer la régularisation →</Link>
            )}
          </>
        )}

        {bilan.echeances.some((e) => e.statut !== 'publie') && (
          <div className="mt-4 border-t border-gray-100 pt-3">
            <h4 className="text-sm font-semibold text-gray-900">Calendrier d’appels voté</h4>
            <ul className="divide-y divide-gray-100">
              {bilan.echeances.map((echeance) => (
                <LigneEcheance key={echeance.date} echeance={echeance} annee={annee} />
              ))}
            </ul>
          </div>
        )}

        <details className="mt-3 border-t border-gray-100 pt-1">
          <summary className="cursor-pointer py-2 text-sm font-medium text-blue-600">Voir le détail</summary>
          <Detail bilan={bilan} fondsTravauxCumule={fondsTravauxCumule} />
        </details>
      </Card>
    </section>
  );
}
