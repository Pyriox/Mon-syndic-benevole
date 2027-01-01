import Link from 'next/link';
import { cache } from 'react';
import Card from '@/components/ui/Card';
import CoproprietaireBalanceHistory from '../coproprietaires/CoproprietaireBalanceHistory';
import { getCoproprietaireDashboardSnapshot, getSyndicDashboardSnapshot } from '@/lib/cached-queries';
import { formatDate, formatEuros } from '@/lib/utils';
import { libelleSolde, sensDuSolde } from '@/lib/balance';
import { createClient } from '@/lib/supabase/server';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  BellRing,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  FileText,
  HardHat,
  Mail,
  Radio,
  Scale,
  Send,
  Wallet,
} from 'lucide-react';

const getSyndicDashboardSnapshotCached = cache(
  async (coproId: string) => getSyndicDashboardSnapshot(coproId)
);

const pluriel = (n: number) => (n > 1 ? 's' : '');
const jourMois = (date: string) => formatDate(date, { day: 'numeric', month: 'long', year: undefined });

export function DashboardHeaderSkeleton() {
  return (
    <div className="space-y-2 animate-pulse">
      <div className="h-8 w-52 rounded bg-gray-200" />
      <div className="h-4 w-72 rounded bg-gray-100" />
    </div>
  );
}

export function DashboardAlertSkeleton() {
  return <div className="h-20 rounded-xl border border-gray-200 bg-gray-50 animate-pulse" />;
}

export function DashboardKpiGridSkeleton({ columns = 3 }: { columns?: 2 | 3 }) {
  const gridClass = columns === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3';
  return (
    <div className={`grid grid-cols-1 ${gridClass} gap-4`}>
      {Array.from({ length: columns }).map((_, index) => (
        <Card key={index} className="animate-pulse">
          <div className="h-20 rounded bg-gray-100" />
        </Card>
      ))}
    </div>
  );
}

export function DashboardPanelSkeleton({ cards = 1 }: { cards?: number }) {
  return (
    <div className={`grid grid-cols-1 ${cards > 1 ? 'lg:grid-cols-2' : ''} gap-6`}>
      {Array.from({ length: cards }).map((_, index) => (
        <Card key={index} className="animate-pulse">
          <div className="h-48 rounded bg-gray-100" />
        </Card>
      ))}
    </div>
  );
}

// ── Espace copropriétaire ─────────────────────────────────────────────────────

type CoproData = Awaited<ReturnType<typeof getCoproprietaireDashboardSnapshot>>;

const FICHE_ABSENTE = (
  <Card className="text-center py-8">
    <p className="text-gray-500 text-sm italic">
      Votre fiche copropriétaire n&apos;est pas encore associée à ce compte. Contactez votre syndic.
    </p>
  </Card>
);

const nomAffiche = (fiche: NonNullable<CoproData['fiche']>) =>
  fiche.raison_sociale ?? ([fiche.prenom, fiche.nom].filter(Boolean).join(' ') || 'Mon compte');

export async function CoproDashboardHeader({
  userId,
  coproId,
  coproprieteName,
}: {
  userId: string;
  coproId: string;
  coproprieteName: string | null;
}) {
  const data = await getCoproprietaireDashboardSnapshot(userId, coproId);

  return (
    <div>
      <h2 className="text-2xl font-bold text-gray-900">
        {data.displayFirstName ? `Bonjour, ${data.displayFirstName}` : 'Tableau de bord'}
      </h2>
      <p className="text-gray-500 mt-1">
        {coproprieteName ?? 'Sélectionnez une copropriété dans le menu de navigation'}
      </p>
    </div>
  );
}

export async function CoproDashboardAlert({ userId, coproId }: { userId: string; coproId: string }) {
  const data = await getCoproprietaireDashboardSnapshot(userId, coproId);

  if (!data.prochaineAG || data.joursAvantAG === null || data.joursAvantAG > 30) {
    return null;
  }

  return (
    <div className="flex items-start gap-3 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
      <BellRing size={18} className="text-amber-700 shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-amber-800">
          Assemblée Générale dans{' '}
          <span className="inline-flex items-center bg-amber-100 text-amber-700 rounded-md px-2 py-0.5 text-xs font-bold">
            J&minus;{data.joursAvantAG}
          </span>
        </p>
        <p className="text-xs text-amber-700 mt-0.5 break-words">
          {data.prochaineAG.titre} &middot; {jourMois(data.prochaineAG.date_ag)}
        </p>
      </div>
      <Link
        href={`/assemblees/${data.prochaineAG.id}`}
        className="shrink-0 inline-flex min-h-8 items-center text-xs text-amber-700 hover:text-amber-900 font-semibold underline-offset-2 hover:underline"
      >
        Voir &rarr;
      </Link>
    </div>
  );
}

export async function CoproDashboardMain({ userId, coproId }: { userId: string; coproId: string }) {
  const data = await getCoproprietaireDashboardSnapshot(userId, coproId);

  if (!data.fiche) return FICHE_ABSENTE;

  return (
    <>
      {renderCoproDashboardKpis(data)}
      {renderCoproDashboardCharges(data)}
      {renderCoproDashboardHistoryAndAssemblies(data, nomAffiche(data.fiche), data.fiche.id)}
    </>
  );
}

export async function CoproDashboardKpis({ userId, coproId }: { userId: string; coproId: string }) {
  const data = await getCoproprietaireDashboardSnapshot(userId, coproId);
  return data.fiche ? renderCoproDashboardKpis(data) : FICHE_ABSENTE;
}

export async function CoproDashboardCharges({ userId, coproId }: { userId: string; coproId: string }) {
  const data = await getCoproprietaireDashboardSnapshot(userId, coproId);
  return data.fiche ? renderCoproDashboardCharges(data) : null;
}

export async function CoproDashboardHistoryAndAssemblies({ userId, coproId }: { userId: string; coproId: string }) {
  const data = await getCoproprietaireDashboardSnapshot(userId, coproId);
  return data.fiche ? renderCoproDashboardHistoryAndAssemblies(data, nomAffiche(data.fiche), data.fiche.id) : null;
}

const COULEURS_SOLDE = {
  du: { fond: 'bg-red-100', icone: 'text-red-600', texte: 'text-red-600' },
  avoir: { fond: 'bg-green-100', icone: 'text-green-600', texte: 'text-green-700' },
  solde: { fond: 'bg-gray-100', icone: 'text-gray-500', texte: 'text-gray-900' },
};

function renderCoproDashboardKpis(data: CoproData) {
  const sens = sensDuSolde(data.solde);
  const sensFdt = sensDuSolde(data.soldeFondsTravaux);

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
      <Card className="flex items-center gap-4">
        <div className={`p-3 rounded-xl shrink-0 ${COULEURS_SOLDE[sens].fond}`}>
          <Scale size={24} className={COULEURS_SOLDE[sens].icone} />
        </div>
        <div>
          <p className="text-xs text-gray-500 font-medium">Mon solde</p>
          <p className={`text-2xl font-bold ${COULEURS_SOLDE[sens].texte}`}>{libelleSolde(data.solde)}</p>
          <p className="text-xs text-gray-500 mt-0.5">
            {sens === 'du' ? 'Charges à régler' : sens === 'avoir' ? 'Avance de trésorerie' : 'Aucune somme due'}
          </p>
        </div>
      </Card>

      <Card className="flex items-center gap-4">
        <div className={`p-3 rounded-xl shrink-0 ${COULEURS_SOLDE[sensFdt].fond}`}>
          <HardHat size={24} className={COULEURS_SOLDE[sensFdt].icone} />
        </div>
        <div>
          <p className="text-xs text-gray-500 font-medium">Fonds de travaux</p>
          <p className={`text-2xl font-bold ${COULEURS_SOLDE[sensFdt].texte}`}>{libelleSolde(data.soldeFondsTravaux)}</p>
          <p className="text-xs text-gray-500 mt-0.5">Part fonds de travaux de mon compte</p>
        </div>
      </Card>

      <Card className="flex items-center gap-4">
        <div className="p-3 bg-purple-100 rounded-xl shrink-0">
          <CalendarDays size={24} className="text-purple-600" />
        </div>
        {data.prochaineAG ? (
          <div className="min-w-0">
            <p className="text-xs text-gray-500 font-medium">Prochaine AG</p>
            <p className="font-bold text-gray-900 break-words">{data.prochaineAG.titre}</p>
            <p className="text-xs text-gray-500 mt-0.5">{formatDate(data.prochaineAG.date_ag)}</p>
          </div>
        ) : (
          <div>
            <p className="text-xs text-gray-500 font-medium">Prochaine AG</p>
            <p className="text-sm text-gray-500 mt-1 italic">Aucune AG planifiée</p>
          </div>
        )}
      </Card>
    </div>
  );
}

function renderCoproDashboardCharges(data: CoproData) {
  if (data.chargesImpayees.length > 0) {
    const total = data.chargesImpayees.reduce((somme, ligne) => somme + ligne.montant_du, 0);
    return (
      <Card>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-semibold text-gray-900">Mes charges en attente</h3>
            <p className="text-xs text-gray-500">
              {data.chargesImpayees.length} ligne{pluriel(data.chargesImpayees.length)} · {formatEuros(total)}
            </p>
          </div>
          <Link href="/appels-de-fonds" className="inline-flex min-h-8 items-center gap-1 text-sm text-blue-600 hover:underline">
            Voir tout <ArrowRight size={14} />
          </Link>
        </div>
        <ul className="divide-y divide-gray-100">
          {data.chargesImpayees.slice(0, 5).map((ligne) => (
            <li key={ligne.id} className="flex items-center justify-between py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-800 break-words">{ligne.appel?.titre ?? 'Appel de fonds'}</p>
                {ligne.appel?.date_echeance && (
                  <p className="text-xs text-gray-500">Échéance : {formatDate(ligne.appel.date_echeance)}</p>
                )}
              </div>
              <span className="text-sm font-semibold text-red-600 shrink-0 ml-3">
                {formatEuros(ligne.montant_du)}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    );
  }

  // Solde nul : la carte « Mon solde » suffit. Solde débiteur : ne pas annoncer « à jour ».
  if (sensDuSolde(data.solde) !== 'avoir') return null;

  return (
    <Card>
      <div className="flex items-center gap-3 py-1">
        <div className="p-2 bg-green-100 rounded-lg shrink-0">
          <Banknote size={18} className="text-green-600" />
        </div>
        <p className="text-sm font-medium text-green-700">Aucune charge en attente — vous êtes à jour !</p>
      </div>
    </Card>
  );
}

function renderCoproDashboardHistoryAndAssemblies(data: CoproData, displayName: string, coproprietaireId: string) {
  return (
    <>
      <Card>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-semibold text-gray-900">Historique de mes mouvements</h3>
            <p className="text-xs text-gray-500 mt-1">Suivez ici l’évolution de votre solde, les régularisations et les paiements enregistrés.</p>
          </div>
          <span className="text-xs text-gray-500">12 derniers mouvements</span>
        </div>
        <CoproprietaireBalanceHistory
          mode="inline"
          coproprietaireId={coproprietaireId}
          displayName={displayName}
          currentBalance={data.solde}
          initialEvents={data.balanceEvents as React.ComponentProps<typeof CoproprietaireBalanceHistory>['initialEvents']}
          showSummary={false}
        />
      </Card>

      {data.assembleesUpcoming.length > 0 && (
        <Card>
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-semibold text-gray-900">
              <CalendarDays size={18} className="inline mr-2 text-purple-600" />
              Assemblées générales à venir
            </h3>
            <Link href="/assemblees" className="inline-flex min-h-8 items-center gap-1 text-sm text-blue-600 hover:underline">
              Voir tout <ArrowRight size={14} />
            </Link>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {data.assembleesUpcoming.map((ag) => (
              <Link
                key={ag.id}
                href={`/assemblees/${ag.id}`}
                className="p-4 rounded-xl border border-gray-200 hover:border-blue-300 hover:bg-blue-50 transition-colors"
              >
                <p className="font-medium text-gray-800 text-sm">{ag.titre}</p>
                <p className="text-xs text-gray-500 mt-1">{formatDate(ag.date_ag)}</p>
              </Link>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}

// ── Espace syndic : situation du moment ──────────────────────────────────────

export async function SyndicDashboardHeader({
  coproId,
  coproprieteName,
  firstName,
}: {
  coproId: string;
  coproprieteName: string | null;
  firstName?: string | null;
}) {
  const data = await getSyndicDashboardSnapshotCached(coproId);

  return (
    <div>
      <h2 className="text-2xl font-bold text-gray-900">
        {firstName ? `Bonjour, ${firstName}` : 'Tableau de bord'}
      </h2>
      <p className="text-gray-500 mt-1">
        {coproprieteName
          ? `${data.nbLots} lot${pluriel(data.nbLots)} · ${data.nbCoproprietaires} copropriétaire${pluriel(data.nbCoproprietaires)}`
          : 'Sélectionnez une copropriété dans le menu de navigation'}
      </p>
    </div>
  );
}

const lienImpayes = (data: { premiereAnneeImpayee?: number | null }) =>
  data.premiereAnneeImpayee ? `/appels-de-fonds?annee=${data.premiereAnneeImpayee}` : '/appels-de-fonds';

export async function SyndicDashboardAlert({ coproId }: { coproId: string }) {
  const data = await getSyndicDashboardSnapshotCached(coproId);

  const showAgAlert = Boolean(data.agUrgente && data.prochaineAG && data.joursAvantAG !== null);
  const showUnpaidAlert = data.totalMontantImpaye > 0;
  const nbAppels = data.nbAppelsImpayes ?? data.nbLignesImpayees ?? 0;

  if (showAgAlert) {
    return (
      <div className="flex items-start gap-3 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
        <BellRing size={18} className="text-amber-700 shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-amber-800">
            Assemblée Générale dans{' '}
            <span className="inline-flex items-center bg-amber-100 text-amber-700 rounded-md px-2 py-0.5 text-xs font-bold">
              J&minus;{data.joursAvantAG}
            </span>
          </p>
          <p className="text-xs text-amber-700 mt-0.5 line-clamp-2">
            {data.prochaineAG!.titre} &middot; {jourMois(data.prochaineAG!.date_ag)}
          </p>
        </div>
        <Link
          href={`/assemblees/${data.prochaineAG!.id}`}
          className="shrink-0 inline-flex min-h-8 items-center text-xs font-semibold text-amber-700 bg-amber-100 hover:bg-amber-200 px-3 rounded-lg transition-colors whitespace-nowrap"
        >
          Préparer l&apos;AG →
        </Link>
      </div>
    );
  }

  if (!showUnpaidAlert) return null;

  return (
    <div className="flex flex-wrap items-start gap-3 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
      <BellRing size={18} className="text-red-600 shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-red-800">
          {nbAppels} appel{pluriel(nbAppels)} de fonds en retard
        </p>
        <p className="text-xs text-red-700 mt-0.5">
          {formatEuros(data.totalMontantImpaye)} impayés par {data.nbImpayes} copropriétaire{pluriel(data.nbImpayes)}.
        </p>
      </div>
      <Link
        href={lienImpayes(data)}
        className="shrink-0 inline-flex min-h-8 items-center text-xs font-semibold text-red-700 bg-red-100 hover:bg-red-200 px-3 rounded-lg transition-colors whitespace-nowrap"
      >
        Voir les impayés →
      </Link>
    </div>
  );
}

function CarteAction({
  ton,
  icone: Icone,
  titre,
  texte,
  href,
  action,
}: {
  ton: 'red' | 'orange' | 'yellow' | 'sky' | 'blue' | 'violet' | 'indigo';
  icone: React.ElementType;
  titre: string;
  texte: string;
  href: string;
  action: string;
}) {
  const tons = {
    red: ['bg-red-50 border-red-200', 'text-red-600', 'bg-red-600 hover:bg-red-700'],
    orange: ['bg-orange-50 border-orange-200', 'text-orange-600', 'bg-orange-600 hover:bg-orange-700'],
    yellow: ['bg-yellow-50 border-yellow-200', 'text-yellow-700', 'bg-yellow-700 hover:bg-yellow-800'],
    sky: ['bg-sky-50 border-sky-200', 'text-sky-600', 'bg-sky-700 hover:bg-sky-800'],
    blue: ['bg-blue-50 border-blue-200', 'text-blue-600', 'bg-blue-600 hover:bg-blue-700'],
    violet: ['bg-violet-50 border-violet-200', 'text-violet-600', 'bg-violet-600 hover:bg-violet-700'],
    indigo: ['bg-indigo-50 border-indigo-200', 'text-indigo-600', 'bg-indigo-600 hover:bg-indigo-700'],
  }[ton];

  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 border rounded-xl ${tons[0]}`}>
      <div className="flex items-start gap-3 min-w-0">
        <Icone size={20} className={`shrink-0 mt-0.5 ${tons[1]}`} />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-gray-900">{titre}</p>
          <p className="text-xs text-gray-600 mt-0.5">{texte}</p>
        </div>
      </div>
      <Link
        href={href}
        className={`shrink-0 inline-flex min-h-9 items-center text-sm font-semibold text-white px-4 rounded-lg transition-colors ${tons[2]}`}
      >
        {action}
      </Link>
    </div>
  );
}

type SyndicData = Awaited<ReturnType<typeof getSyndicDashboardSnapshot>>;

/** L'action prioritaire est-elle « incidents sans suivi » ? La carte de tâches serait alors un doublon. */
function incidentsEnTete(data: SyndicData) {
  const impayesIci = data.totalMontantImpaye > 0 && Boolean(data.agUrgente);
  return !impayesIci && !(data.echeancesACreer?.length);
}

export async function SyndicNextAction({ coproId }: { coproId: string }) {
  const data = await getSyndicDashboardSnapshotCached(coproId);
  const agAlerte = Boolean(data.agUrgente && data.prochaineAG);

  const echeance = data.echeancesACreer?.[0];
  if (echeance) {
    return (
      <CarteAction
        ton={echeance.jours <= 7 ? 'red' : 'orange'}
        icone={CalendarPlus}
        titre={`Appel de fonds du ${jourMois(echeance.date)} à créer`}
        texte={`${echeance.jours >= 0 ? `Échéance votée en AG dans ${echeance.jours} jour${pluriel(echeance.jours)}` : 'Échéance votée en AG déjà dépassée'} : aucun appel ne la couvre.`}
        href={`/appels-de-fonds?annee=${echeance.annee}&new=1`}
        action="Créer l’appel →"
      />
    );
  }

  // Les impayés sont déjà signalés par le bandeau, sauf quand l'AG l'occupe.
  if (data.totalMontantImpaye > 0 && agAlerte) {
    return (
      <CarteAction
        ton="red"
        icone={Banknote}
        titre={`${formatEuros(data.totalMontantImpaye)} d’impayés à régulariser`}
        texte={`${data.nbImpayes} copropriétaire${pluriel(data.nbImpayes)} concerné${pluriel(data.nbImpayes)} — relancez-les ou enregistrez les paiements.`}
        href={lienImpayes(data)}
        action="Gérer les impayés →"
      />
    );
  }

  if (data.incidentsAnciens.length > 0) {
    const n = data.incidentsAnciens.length;
    return (
      <CarteAction
        ton="orange"
        icone={AlertTriangle}
        titre={`${n} incident${pluriel(n)} sans suivi depuis 7+ jours`}
        texte="Mettez à jour ces incidents pour garder une trace et informer les copropriétaires."
        href="/incidents"
        action="Voir les incidents →"
      />
    );
  }

  if (data.nbAppelsBrouillon > 0) {
    const n = data.nbAppelsBrouillon;
    return (
      <CarteAction
        ton="yellow"
        icone={FileText}
        titre={`${n} appel${pluriel(n)} de fonds en brouillon`}
        texte={`Publiez-${n > 1 ? 'les' : 'le'} pour que les copropriétaires reçoivent leur avis de paiement.`}
        href={data.anneeBrouillon ? `/appels-de-fonds?annee=${data.anneeBrouillon}` : '/appels-de-fonds'}
        action="Publier →"
      />
    );
  }

  if (data.appelsSansEmail.length > 0) {
    const appel = data.appelsSansEmail[0];
    const autres = data.appelsSansEmail.length - 1;
    return (
      <CarteAction
        ton="sky"
        icone={Mail}
        titre={`Appel de fonds publié sans avis envoyé${autres > 0 ? ` (+ ${autres} autre${pluriel(autres)})` : ''}`}
        texte={`${appel.titre}${appel.date_echeance ? ` · échéance ${jourMois(appel.date_echeance)}` : ''} — les copropriétaires n’ont pas encore reçu leur avis.`}
        href={appel.exercice ? `/appels-de-fonds?annee=${appel.exercice}` : '/appels-de-fonds'}
        action="Envoyer les avis →"
      />
    );
  }

  if (data.agEnCours) {
    return (
      <CarteAction
        ton="blue"
        icone={Radio}
        titre="AG en cours — clôturez après les votes"
        texte={`${data.agEnCours.titre} · ${jourMois(data.agEnCours.date_ag)}`}
        href={`/assemblees/${data.agEnCours.id}`}
        action="Gérer l’AG →"
      />
    );
  }

  if (data.agTermineeSansPV) {
    return (
      <CarteAction
        ton="violet"
        icone={Send}
        titre="PV d’AG à envoyer aux copropriétaires"
        texte={`${data.agTermineeSansPV.titre} · ${jourMois(data.agTermineeSansPV.date_ag)} — envoyez-le par e-mail depuis la page de l’AG.`}
        href={`/assemblees/${data.agTermineeSansPV.id}`}
        action="Envoyer le PV →"
      />
    );
  }

  if (data.prochainAppelAVenir) {
    const { date_echeance: date, titre, exercice } = data.prochainAppelAVenir;
    const jours = Math.ceil((Date.parse(date) - new Date().setUTCHours(0, 0, 0, 0)) / 86_400_000);
    if (jours >= 0 && jours <= 30) {
      return (
        <CarteAction
          ton="indigo"
          icone={FileText}
          titre={`Prochain appel de fonds dans J−${jours}`}
          texte={`${titre} · échéance le ${jourMois(date)}`}
          href={`/appels-de-fonds?annee=${exercice ?? date.slice(0, 4)}`}
          action="Voir l’appel →"
        />
      );
    }
  }

  // Ne pas annoncer « tout est à jour » tant que de l'argent reste dû ou que la copropriété est vide.
  if (data.totalMontantImpaye > 0 || (data.soldesDus ?? 0) > 0 || data.nbCoproprietaires === 0) return null;

  return (
    <div className="flex items-center gap-3 px-4 py-3 bg-green-50 border border-green-200 rounded-xl">
      <div className="p-2 bg-green-100 rounded-lg shrink-0">
        <CheckCircle2 size={18} className="text-green-600" />
      </div>
      <div>
        <p className="text-sm font-semibold text-green-800">Tout est à jour</p>
        <p className="text-xs text-green-700 mt-0.5">Aucun impayé ni action urgente détectés.</p>
      </div>
    </div>
  );
}

export async function SyndicSituation({ coproId }: { coproId: string }) {
  const data = await getSyndicDashboardSnapshotCached(coproId);
  const retard = data.totalMontantImpaye > 0;
  const incidents = data.nbIncidentsOuverts;
  const cartes = [
    {
      titre: 'À encaisser des copropriétaires',
      valeur: formatEuros(data.soldesDus),
      detail: retard
        ? `dont ${formatEuros(data.totalMontantImpaye)} en retard`
        : data.soldesDus > 0 ? 'Aucun retard de paiement' : 'Tout le monde est à jour',
      href: retard ? lienImpayes(data) : '/coproprietaires',
      icone: Wallet,
      fond: retard ? 'bg-red-600' : data.soldesDus > 0 ? 'bg-amber-500' : 'bg-emerald-600',
      couleur: retard ? 'text-red-600' : 'text-gray-900',
    },
    {
      titre: 'Incidents en cours',
      valeur: String(incidents),
      detail: incidents === 0 ? 'Aucun incident ouvert' : 'Hors travaux planifiés',
      href: '/incidents',
      icone: incidents === 0 ? CheckCircle2 : AlertTriangle,
      fond: incidents === 0 ? 'bg-emerald-600' : 'bg-orange-500',
      couleur: 'text-gray-900',
    },
  ];

  return (
    <section aria-label="Situation actuelle" className="space-y-3">
      <h3 className="text-lg font-semibold text-gray-900">Aujourd’hui</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {cartes.map((carte) => (
          <Link key={carte.titre} href={carte.href} className="rounded-xl focus-visible:outline-2 focus-visible:outline-blue-600">
            <Card padding="sm" className="flex h-full items-center gap-3 hover:border-blue-300">
              <span className={`shrink-0 rounded-lg p-2.5 text-white ${carte.fond}`}><carte.icone size={20} /></span>
              <div className="min-w-0">
                <p className="text-xs font-medium text-gray-500">{carte.titre}</p>
                <p className={`text-xl font-bold ${carte.couleur}`}>{carte.valeur}</p>
                <p className="text-xs text-gray-600">{carte.detail}</p>
              </div>
            </Card>
          </Link>
        ))}
      </div>
    </section>
  );
}

export async function SyndicDashboardTasks({ coproId }: { coproId: string }) {
  const data = await getSyndicDashboardSnapshotCached(coproId);

  if (data.incidentsAnciens.length === 0 || incidentsEnTete(data)) {
    return null;
  }

  const n = data.incidentsAnciens.length;
  return (
    <Card padding="md">
      <div className="flex items-center gap-2 mb-2">
        <BellRing size={16} className="text-red-500" />
        <h3 className="font-semibold text-gray-900">Alertes &amp; tâches à traiter</h3>
      </div>
      <div className="flex flex-wrap items-start gap-3 justify-between py-2">
        <div className="min-w-0">
          <p className="text-sm font-medium text-gray-800">
            {n} incident{pluriel(n)} ouvert{pluriel(n)} sans suivi depuis plus de 7 jours
          </p>
          <p className="text-xs text-gray-500 break-words">
            {data.incidentsAnciens.map((incident) => incident.titre).join(', ')}
          </p>
        </div>
        <Link href="/incidents" className="inline-flex min-h-8 items-center text-xs text-blue-600 hover:underline font-medium shrink-0">
          Voir &rarr;
        </Link>
      </div>
    </Card>
  );
}

export async function SyndicDashboardAssemblies({ coproId }: { coproId: string }) {
  const data = await getSyndicDashboardSnapshotCached(coproId);

  if (data.assemblees.length === 0) {
    return (
      <Card>
        <h3 className="font-semibold text-gray-900 mb-3">
          <CalendarDays size={18} className="inline mr-2 text-purple-600" />
          Assemblées générales à venir
        </h3>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-gray-50 rounded-xl border border-dashed border-gray-200">
          <p className="text-sm text-gray-500">Aucune AG planifiée pour le moment.</p>
          <Link
            href="/assemblees"
            className="shrink-0 inline-flex min-h-9 items-center text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 px-3 rounded-lg transition-colors"
          >
            Créer une AG →
          </Link>
        </div>
      </Card>
    );
  }

  return (
    <Card>
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-semibold text-gray-900">
          <CalendarDays size={18} className="inline mr-2 text-purple-600" />
          Assemblées générales à venir
        </h3>
        <Link href="/assemblees" className="inline-flex min-h-8 items-center gap-1 text-sm text-blue-600 hover:underline">
          Voir tout <ArrowRight size={14} />
        </Link>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {data.assemblees.map((ag) => (
          <Link
            key={ag.id}
            href={`/assemblees/${ag.id}`}
            className="p-4 rounded-xl border border-gray-200 hover:border-blue-300 hover:bg-blue-50 transition-colors"
          >
            <p className="font-medium text-gray-800 text-sm">{ag.titre}</p>
            <p className="text-xs text-gray-500 mt-1">{formatDate(ag.date_ag)}</p>
          </Link>
        ))}
      </div>
    </Card>
  );
}

// ============================================================
// OnboardingChecklist : guide pas-à-pas pour les nouveaux syndics
// ============================================================
export async function OnboardingChecklist({ coproId }: { coproId: string }) {
  const data = await getSyndicDashboardSnapshotCached(coproId);

  const hasLots = data.nbLots > 0;
  const hasCopros = data.nbCoproprietaires > 0;
  const hasAG = data.aDejaUneAG;
  // Tous exercices confondus : le guide ne doit pas réapparaître à chaque nouvelle année.
  const hasAppels = data.aDejaUnAppel;

  // Bannière « Configuration terminée » : visible 7 jours sur une copropriété récente.
  if (hasLots && hasCopros && hasAG && hasAppels) {
    const supabase = await createClient();
    const { data: coproRow } = await supabase
      .from('coproprietes')
      .select('onboarding_completed_at, created_at')
      .eq('id', coproId)
      .single();

    const jour = 24 * 60 * 60 * 1000;
    const now = new Date();
    let completedAt = coproRow?.onboarding_completed_at ? new Date(coproRow.onboarding_completed_at) : null;
    if (!completedAt) {
      if (!coproRow?.created_at || now.getTime() - Date.parse(coproRow.created_at) > 30 * jour) return null;
      completedAt = now;
      await supabase
        .from('coproprietes')
        .update({ onboarding_completed_at: completedAt.toISOString() })
        .eq('id', coproId);
    }

    if (now.getTime() - completedAt.getTime() >= 7 * jour) return null;

    return (
      <div className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 flex items-center gap-3">
        <div className="p-2 bg-green-100 rounded-lg shrink-0">
          <CheckCircle2 size={18} className="text-green-600" />
        </div>
        <div>
          <p className="text-sm font-semibold text-green-800">Configuration terminée — votre copropriété est opérationnelle !</p>
          <p className="text-xs text-green-700 mt-0.5">Tous les modules sont configurés. Vous pouvez gérer votre copropriété en toute autonomie.</p>
        </div>
      </div>
    );
  }

  const steps: { done: boolean; label: string; href: string; hint: string }[] = [
    { done: true, label: 'Copropriété créée', href: '/coproprietes', hint: 'Votre espace est prêt.' },
    {
      done: hasLots,
      label: 'Ajouter les lots',
      href: `/coproprietes/${coproId}`,
      hint: 'Renseignez les parties privatives (appartements, caves, parkings…) et leurs tantièmes.',
    },
    {
      done: hasCopros,
      label: 'Ajouter les copropriétaires',
      href: '/coproprietaires',
      hint: 'Associez chaque copropriétaire à ses lots.',
    },
    {
      done: hasAG,
      label: 'Préparer la première AG',
      href: '/assemblees',
      hint: 'Faites voter le budget prévisionnel en assemblée générale.',
    },
    {
      done: hasAppels,
      label: 'Émettre un appel de fonds',
      href: '/appels-de-fonds',
      hint: 'Publiez votre premier appel après approbation du budget en AG.',
    },
  ];

  const completedCount = steps.filter((s) => s.done).length;
  const nextStep = steps.find((s) => !s.done);

  return (
    <div className="rounded-xl border border-blue-200 bg-blue-50 px-5 py-4 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-blue-900">
            Démarrage — {completedCount}/{steps.length} étapes complètes
          </p>
          {nextStep && <p className="text-xs text-blue-700 mt-0.5">Prochaine étape : {nextStep.label}</p>}
        </div>
      </div>

      <div className="h-1.5 w-full rounded-full bg-blue-200">
        <div
          className="h-full rounded-full bg-blue-600 transition-all"
          style={{ width: `${(completedCount / steps.length) * 100}%` }}
        />
      </div>

      <ol className="space-y-2">
        {steps.map((step, index) => (
          <li key={step.label} className="flex items-start gap-3">
            <span
              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                step.done ? 'bg-green-600 text-white' : 'border border-blue-400 bg-white text-blue-700'
              }`}
            >
              {step.done ? '✓' : index + 1}
            </span>
            {step.done ? (
              <span className="text-sm text-gray-500 line-through">{step.label}</span>
            ) : (
              <div>
                <Link href={step.href} className="inline-flex min-h-8 items-center text-sm font-medium text-blue-700 hover:underline">
                  {step.label} →
                </Link>
                {step === nextStep && <p className="text-xs text-gray-600">{step.hint}</p>}
              </div>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
