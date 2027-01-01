// ============================================================
// Dashboard principal — Vue synthétique de la copropriété
// Affiche les KPIs, dépenses récentes, incidents et AG à venir
// ============================================================
import type { Metadata } from 'next';
export const metadata: Metadata = { title: 'Tableau de bord' };

import { requireCoproAccess } from '@/lib/supabase/require-copro-access';
import { isSubscribed } from '@/lib/subscription';
import { createClient } from '@/lib/supabase/server';
import Link from 'next/link';
import { Suspense } from 'react';
import Card from '@/components/ui/Card';
import PageHelp from '@/components/ui/PageHelp';
import ReadOnlyBanner from '@/components/ui/ReadOnlyBanner';
import AccountActivatedBanner from '@/components/ui/AccountActivatedBanner';
import SectionErrorBoundary from '@/components/ui/SectionErrorBoundary';
import { Building2, MessageSquare } from 'lucide-react';
import {
  CoproDashboardAlert,
  CoproDashboardHeader,
  CoproDashboardCharges,
  CoproDashboardHistoryAndAssemblies,
  CoproDashboardKpis,
  SyndicDashboardAlert,
  SyndicDashboardAssemblies,
  SyndicDashboardHeader,
  SyndicDashboardTasks,
  SyndicNextAction,
  SyndicSituation,
  OnboardingChecklist,
  DashboardHeaderSkeleton,
  DashboardAlertSkeleton,
  DashboardKpiGridSkeleton,
  DashboardPanelSkeleton,
} from './DashboardSections';
import { SyndicBilanExercice } from './SyndicBilan';
import AnneeSelector from '@/components/ui/AnneeSelector';
import { premiereAnnee } from '@/lib/earlier-year';
import { anneeCourante, lireAnnee } from '@/lib/exercice';

async function SupportUnreadBanner() {
  let count: number | null = null;
  try {
    const supabase = await createClient();
    ({ count } = await supabase
      .from('support_messages')
      .select('*', { count: 'exact', head: true })
      .eq('author', 'admin')
      .eq('client_read', false));
  } catch {
    return null;
  }
  if (!count) return null;
  return (
    <Link
      href="/aide"
      className="flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 hover:bg-blue-100 transition-colors"
    >
      <div className="relative shrink-0">
        <MessageSquare size={18} className="text-blue-600" />
        <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-blue-500 ring-2 ring-blue-50" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-blue-800">
          {count === 1 ? 'Nouveau message du support' : `${count} nouveaux messages du support`}
        </p>
        <p className="text-xs text-blue-600 mt-0.5">Cliquez pour consulter votre demande dans Aide &amp; Contact.</p>
      </div>
      <span className="shrink-0 text-xs font-semibold text-blue-600">Voir →</span>
    </Link>
  );
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ annee?: string }> }) {
  const { user, selectedCoproId, role: userRole, copro: copropriete, trialUsed } = await requireCoproAccess();
  const syndicFirstName = (user.user_metadata?.prenom as string | undefined) ?? null;
  const scopeId = selectedCoproId ?? 'none';
  const anneeMin = await premiereAnnee(selectedCoproId);
  const annee = Math.max(lireAnnee((await searchParams).annee) ?? anneeCourante(), anneeMin);

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <Suspense fallback={null}>
        <AccountActivatedBanner />
      </Suspense>
      {userRole !== 'copropriétaire' && copropriete && !isSubscribed(copropriete.plan) && (
        <ReadOnlyBanner freemium trialUsed={trialUsed} />
      )}
      <Suspense fallback={null}>
        <SupportUnreadBanner />
      </Suspense>
      {userRole === 'copropriétaire' ? (
        <Suspense fallback={<DashboardHeaderSkeleton />}>
          <CoproDashboardHeader
            userId={user.id}
            coproId={scopeId}
            coproprieteName={copropriete?.nom ?? null}
          />
        </Suspense>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <Suspense fallback={<DashboardHeaderSkeleton />}>
            <SyndicDashboardHeader coproId={scopeId} coproprieteName={copropriete?.nom ?? null} firstName={syndicFirstName} />
          </Suspense>
          {copropriete && (
            <Suspense fallback={null}>
              <AnneeSelector annee={annee} min={anneeMin} />
            </Suspense>
          )}
        </div>
      )}

      {copropriete && userRole === 'copropriétaire' && (
        <PageHelp tone="slate">
          Retrouvez ici vos soldes, documents partagés et prochaines échéances liées à votre copropriété.
        </PageHelp>
      )}

      {!copropriete &&
        (userRole === 'copropriétaire' ? (
          <Card className="text-center py-12">
            <Building2 size={48} className="mx-auto text-gray-500 mb-4" />
            <h3 className="text-lg font-semibold text-gray-700">Vous n&apos;êtes rattaché à aucune copropriété</h3>
            <p className="text-gray-500 text-sm mt-2 max-w-sm mx-auto">
              Attendez l&apos;invitation de votre syndic pour accéder à votre espace copropriétaire.
            </p>
          </Card>
        ) : (
          <Card className="text-center py-14">
            <Building2 size={52} className="mx-auto text-blue-200 mb-5" />
            <h3 className="text-xl font-bold text-gray-800">Bienvenue sur Mon Syndic Bénévole !</h3>
            <p className="text-gray-500 text-sm mt-2 max-w-sm mx-auto">
              Commencez par créer votre première copropriété pour configurer lots, copropriétaires, finances et documents.
            </p>
            <Link
              href="/coproprietes/nouvelle"
              className="inline-flex items-center gap-2 mt-6 bg-blue-600 hover:bg-blue-700 text-white font-semibold px-6 py-3 rounded-xl transition-colors shadow-sm"
            >
              <Building2 size={18} />
              Créer ma première copropriété
            </Link>
          </Card>
        ))}

      {copropriete && userRole === 'copropriétaire' && (
        <>
          <Suspense fallback={<DashboardAlertSkeleton />}>
            <CoproDashboardAlert userId={user.id} coproId={scopeId} />
          </Suspense>

          <Suspense fallback={<DashboardKpiGridSkeleton columns={3} />}>
            <CoproDashboardKpis userId={user.id} coproId={scopeId} />
          </Suspense>

          <Suspense fallback={<DashboardPanelSkeleton />}>
            <CoproDashboardCharges userId={user.id} coproId={scopeId} />
          </Suspense>

          <Suspense fallback={<DashboardPanelSkeleton cards={2} />}>
            <CoproDashboardHistoryAndAssemblies userId={user.id} coproId={scopeId} />
          </Suspense>
        </>
      )}

      {copropriete && userRole !== 'copropriétaire' && (
        <>
          <Suspense fallback={null}>
            <SectionErrorBoundary>
              <OnboardingChecklist coproId={scopeId} />
            </SectionErrorBoundary>
          </Suspense>

          <Suspense fallback={<DashboardAlertSkeleton />}>
            <SectionErrorBoundary>
              <SyndicDashboardAlert coproId={scopeId} />
            </SectionErrorBoundary>
          </Suspense>

          <Suspense fallback={<DashboardPanelSkeleton />}>
            <SectionErrorBoundary>
              <SyndicNextAction coproId={scopeId} />
            </SectionErrorBoundary>
          </Suspense>

          <Suspense key={annee} fallback={<DashboardKpiGridSkeleton columns={3} />}>
            <SectionErrorBoundary>
              <SyndicBilanExercice coproId={scopeId} coproprieteNom={copropriete.nom} annee={annee} />
            </SectionErrorBoundary>
          </Suspense>

          <Suspense fallback={<DashboardKpiGridSkeleton columns={3} />}>
            <SectionErrorBoundary>
              <SyndicSituation coproId={scopeId} />
            </SectionErrorBoundary>
          </Suspense>

          <Suspense fallback={<DashboardPanelSkeleton cards={2} />}>
            <SectionErrorBoundary>
              <SyndicDashboardTasks coproId={scopeId} />
            </SectionErrorBoundary>
          </Suspense>

          <Suspense fallback={<DashboardPanelSkeleton />}>
            <SectionErrorBoundary>
              <SyndicDashboardAssemblies coproId={scopeId} />
            </SectionErrorBoundary>
          </Suspense>

          <PageHelp tone="blue">
            Ce tableau de bord présente l’exercice choisi et la situation du jour.
            Changez d’année avec les flèches en haut de page.
          </PageHelp>
        </>
      )}
    </div>
  );
}
