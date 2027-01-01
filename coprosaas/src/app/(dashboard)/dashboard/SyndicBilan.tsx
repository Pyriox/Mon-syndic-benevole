// Vue d'un exercice sur le tableau de bord : budget voté, appelé, encaissé, dépensé.
import Link from 'next/link';
import Card from '@/components/ui/Card';
import { getBilanSyndic } from '@/lib/cached-queries';
import { formatDate, formatEuros, LABELS_CATEGORIE } from '@/lib/utils';
import type { BilanExercice, EcheanceVotee } from '@/lib/bilan-exercice';
import ExportBilanButton from './ExportBilanButton';

const libelle = (categorie: string) => LABELS_CATEGORIE[categorie] ?? categorie;

const LIEN = 'inline-flex min-h-8 items-center text-sm font-medium text-blue-600 hover:underline';

function Indicateur({ titre, valeur, children }: { titre: string; valeur: string; children?: React.ReactNode }) {
  return (
    <Card padding="sm" className="min-w-0">
      <p className="text-xs font-medium text-gray-500">{titre}</p>
      <p className="mt-0.5 text-xl font-bold text-gray-900 break-words">{valeur}</p>
      <div className="mt-0.5 space-y-0.5 text-xs text-gray-600">{children}</div>
    </Card>
  );
}

function badgeExercice(bilan: BilanExercice, regularisationCloturee: boolean) {
  if (regularisationCloturee) return { texte: 'Clôturé', classe: 'bg-gray-100 text-gray-700' };
  if (bilan.statut === 'passe') return { texte: 'Passé — non clôturé', classe: 'bg-amber-100 text-amber-800' };
  if (bilan.statut === 'en_cours') return { texte: 'En cours', classe: 'bg-blue-100 text-blue-800' };
  return { texte: 'Prévisionnel', classe: 'bg-violet-100 text-violet-800' };
}

function LigneEcheance({ echeance, annee }: { echeance: EcheanceVotee; annee: number }) {
  const etats = {
    a_creer: { texte: 'À créer', classe: 'bg-red-100 text-red-800', action: 'Créer l’appel' },
    brouillon: { texte: 'Brouillon', classe: 'bg-yellow-100 text-yellow-800', action: 'Publier' },
    publie: { texte: 'Publié', classe: 'bg-green-100 text-green-800', action: 'Voir' },
  }[echeance.statut];
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2">
      <div className="min-w-0">
        <p className="text-sm font-medium text-gray-800">{formatDate(echeance.date)}</p>
        {echeance.titre && <p className="text-xs text-gray-500">{echeance.titre}</p>}
      </div>
      <div className="flex items-center gap-3">
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${etats.classe}`}>{etats.texte}</span>
        <Link href={`/appels-de-fonds?annee=${annee}${echeance.statut === 'a_creer' ? '&new=1' : ''}`} className={LIEN}>
          {etats.action}
        </Link>
      </div>
    </li>
  );
}

function BudgetParPoste({ bilan }: { bilan: BilanExercice }) {
  if (bilan.comparaison) {
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-xs text-gray-500">
              <th className="py-2 text-left font-medium">Catégorie</th>
              <th className="py-2 pl-2 text-right font-medium">Voté</th>
              <th className="py-2 pl-2 text-right font-medium">Dépensé</th>
              <th className="py-2 pl-2 text-right font-medium">Écart</th>
            </tr>
          </thead>
          <tbody>
            {bilan.comparaison.map((ligne) => {
              const reste = ligne.vote - ligne.depense;
              return (
                <tr key={ligne.categorie} className="border-b border-gray-100">
                  <td className="py-2 text-gray-800">{libelle(ligne.categorie)}</td>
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
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Postes votés</p>
        {bilan.budget.postes.length > 0 ? (
          <ul className="divide-y divide-gray-100">
            {bilan.budget.postes.map((poste, index) => (
              <li key={`${poste.libelle}-${index}`} className="flex justify-between gap-3 py-1.5 text-sm">
                <span className="min-w-0 break-words text-gray-700">{poste.libelle}</span>
                <span className="shrink-0 font-semibold text-gray-900">{formatEuros(poste.montant)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-gray-500">Aucun budget voté.</p>
        )}
      </div>
      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Dépenses par catégorie</p>
        {bilan.depense.parCategorie.length > 0 ? (
          <ul className="space-y-2">
            {bilan.depense.parCategorie.map(({ categorie, montant }) => (
              <li key={categorie}>
                <div className="flex justify-between gap-3 text-sm">
                  <span className="text-gray-700">{libelle(categorie)}</span>
                  <span className="font-semibold text-gray-900">{formatEuros(montant)}</span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-gray-100">
                  <div
                    className="h-full rounded-full bg-blue-500"
                    style={{ width: `${bilan.depense.total > 0 ? Math.max(0, Math.round((montant / bilan.depense.total) * 100)) : 0}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-gray-500">Aucune dépense enregistrée.</p>
        )}
      </div>
      {bilan.budget.postes.length > 0 && (
        <p className="text-xs text-gray-500 lg:col-span-2">
          Pour comparer poste par poste, attribuez une catégorie aux lignes du budget dans la résolution d’AG.
        </p>
      )}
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
  const { budget, appele, depense } = bilan;
  const previsionnel = bilan.statut === 'previsionnel';
  const budgetTotal = budget.charges === null && budget.fondsTravaux === null && budget.travaux === 0
    ? null
    : (budget.charges ?? 0) + (budget.fondsTravaux ?? 0) + budget.travaux;
  const badge = badgeExercice(bilan, regularisationCloturee);

  return (
    <section aria-label={`Exercice ${annee}`} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-semibold text-gray-900">Exercice {annee}</h3>
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${badge.classe}`}>{badge.texte}</span>
        </div>
        <ExportBilanButton bilan={bilan} coproprieteNom={coproprieteNom} />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Indicateur titre="Budget voté" valeur={budgetTotal === null ? '—' : formatEuros(budgetTotal)}>
          {budgetTotal === null && <p>Aucun vote trouvé en AG</p>}
          {budget.charges !== null && <p>Charges : {formatEuros(budget.charges)}</p>}
          {budget.fondsTravaux !== null && <p>Fonds de travaux : {formatEuros(budget.fondsTravaux)}</p>}
          {budget.travaux > 0 && <p>Travaux : {formatEuros(budget.travaux)}</p>}
        </Indicateur>
        <Indicateur titre="Appelé" valeur={formatEuros(appele.total)}>
          <p>{appele.nbAppels} appel{appele.nbAppels > 1 ? 's' : ''} publié{appele.nbAppels > 1 ? 's' : ''}</p>
          {appele.nbBrouillons > 0 && <p className="text-yellow-700">+ {formatEuros(appele.montantBrouillons)} en brouillon</p>}
        </Indicateur>
        <Indicateur titre="Encaissé" valeur={formatEuros(bilan.encaisse)}>
          <p>{bilan.resteAEncaisser > 0 ? `Reste ${formatEuros(bilan.resteAEncaisser)}` : 'Rien à encaisser'}</p>
        </Indicateur>
        <Indicateur titre="Dépensé" valeur={formatEuros(depense.total)}>
          <p>{depense.nb} dépense{depense.nb > 1 ? 's' : ''}</p>
          {bilan.tendance && (
            <p>
              {bilan.tendance.pct > 0 ? '+' : ''}{bilan.tendance.pct} % vs {bilan.tendance.anneeReference}
              {bilan.statut === 'en_cours' ? ' à la même date' : ''}
            </p>
          )}
        </Indicateur>
      </div>

      {previsionnel && budgetTotal === null && (
        <Card>
          <p className="text-sm text-gray-700">Le budget {annee} n’a pas encore été voté.</p>
          <Link href="/assemblees" className={LIEN}>Préparer l’assemblée générale →</Link>
        </Card>
      )}

      {bilan.echeances.length > 0 && (
        <Card>
          <h4 className="font-semibold text-gray-900">Calendrier d’appels voté</h4>
          <ul className="divide-y divide-gray-100">
            {bilan.echeances.map((echeance) => (
              <LigneEcheance key={echeance.date} echeance={echeance} annee={annee} />
            ))}
          </ul>
        </Card>
      )}

      {(budget.postes.length > 0 || depense.nb > 0) && (
        <Card>
          <h4 className="mb-3 font-semibold text-gray-900">Budget par poste</h4>
          <BudgetParPoste bilan={bilan} />
        </Card>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {!previsionnel && (
          <Indicateur
            titre="Appelé hors fonds de travaux, moins dépensé"
            valeur={`${bilan.ecartAppelDepense > 0 ? '+' : ''}${formatEuros(bilan.ecartAppelDepense)}`}
          >
            <p>
              {bilan.ecartAppelDepense > 0
                ? 'Trop-appelé provisoire'
                : bilan.ecartAppelDepense < 0 ? 'Dépenses non couvertes' : 'Équilibré'}
            </p>
            {bilan.statut === 'passe' && !regularisationCloturee && (
              <Link href={`/regularisation?annee=${annee}`} className={LIEN}>Préparer la régularisation →</Link>
            )}
          </Indicateur>
        )}
        <Indicateur titre="Fonds de travaux" valeur={formatEuros(appele.fondsTravaux)}>
          <p>appelé pour {annee}</p>
          <p>Cumul appelé, tous exercices : {formatEuros(fondsTravauxCumule)}</p>
        </Indicateur>
      </div>

      {depense.recentes.length > 0 && (
        <Card>
          <div className="flex items-center justify-between gap-3">
            <h4 className="font-semibold text-gray-900">Dernières dépenses {annee}</h4>
            <Link href={`/depenses?annee=${annee}`} className={LIEN}>Voir tout</Link>
          </div>
          <ul className="divide-y divide-gray-100">
            {depense.recentes.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium text-gray-800">{d.titre}</p>
                  <p className="text-xs text-gray-500">{libelle(d.categorie)} · {formatDate(d.date_depense)}</p>
                </div>
                <span className="shrink-0 text-sm font-semibold text-gray-900">{formatEuros(d.montant)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <nav aria-label={`Détail de l’exercice ${annee}`} className="flex flex-wrap gap-x-5">
        <Link href={`/appels-de-fonds?annee=${annee}`} className={LIEN}>Appels de fonds {annee}</Link>
        <Link href={`/depenses?annee=${annee}`} className={LIEN}>Dépenses {annee}</Link>
        <Link href={`/assemblees?annee=${annee}`} className={LIEN}>Assemblées {annee}</Link>
      </nav>
    </section>
  );
}
