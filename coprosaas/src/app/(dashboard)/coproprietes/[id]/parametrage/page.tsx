import type { Metadata } from 'next';
import Link from 'next/link';
import { createClient, getAuthUser } from '@/lib/supabase/server';
import { redirect, notFound } from 'next/navigation';
import PageHelp from '@/components/ui/PageHelp';
import { hasChargesSpecialesAddon } from '@/lib/subscription';
import CoproSettingsPanel from '../CoproSettingsPanel';

interface Props {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const supabase = await createClient();
  const user = await getAuthUser();

  if (!user) {
    return { title: 'Parametrage copropriete' };
  }

  const { data: copro } = await supabase
    .from('coproprietes')
    .select('nom')
    .eq('id', id)
    .eq('syndic_id', user.id)
    .maybeSingle();

  return {
    title: copro?.nom ? `Paramétrage — ${copro.nom}` : 'Paramétrage',
  };
}

export default async function CoproprieteParametragePage({ params }: Props) {
  const { id } = await params;
  const supabase = await createClient();
  const user = await getAuthUser();
  if (!user) redirect('/login');

  const [{ data: copro }, { data: lots }, { data: coproprietaires }, { data: coproAddons }] = await Promise.all([
    supabase
      .from('coproprietes')
      .select('id, nom, adresse, code_postal, ville, created_at, plan, plan_id')
      .eq('id', id)
      .eq('syndic_id', user.id)
      .single(),
    supabase
      .from('lots')
      .select('id, numero, type, tantiemes, coproprietaire_id, batiment, groupes_repartition, tantiemes_groupes, position')
      .eq('copropriete_id', id)
      .order('position', { ascending: true, nullsFirst: false }),
    supabase
      .from('coproprietaires')
      .select('id, nom, prenom, raison_sociale, user_id')
      .eq('copropriete_id', id),
    supabase
      .from('copro_addons')
      .select('addon_key, status, current_period_end, cancel_at_period_end')
      .eq('copropriete_id', id),
  ]);

  if (!copro) notFound();
  const coproMap = Object.fromEntries((coproprietaires ?? []).map((c) => [c.id, c]));

  const specialChargesEnabled = hasChargesSpecialesAddon(coproAddons ?? []);
  const lotCount = lots?.length ?? 0;
  const assignedLotsCount = (lots ?? []).filter((lot) => Object.keys(lot.tantiemes_groupes ?? {}).length > 0).length;
  const specialKeyCount = new Set(
    (lots ?? []).flatMap((lot) => Object.keys(lot.tantiemes_groupes ?? {}))
  ).size;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-gray-900">Paramétrage</h2>
        <p className="mt-1 text-sm text-gray-500">
          {lotCount} lot{lotCount > 1 ? 's' : ''} · {specialKeyCount} clé{specialKeyCount > 1 ? 's' : ''} spéciale{specialKeyCount > 1 ? 's' : ''}
          {specialKeyCount > 0 && ` · ${assignedLotsCount} lot${assignedLotsCount > 1 ? 's' : ''} concerné${assignedLotsCount > 1 ? 's' : ''}`}
        </p>
      </div>

      <PageHelp helpHref="/aide#tantiemes-repartition">
        Définissez ici les bases de répartition (tantièmes généraux, clés spéciales) et les informations de la copropriété.
        Elles s’appliquent aux dépenses, aux appels de fonds et à la régularisation.
      </PageHelp>

      {!specialChargesEnabled && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl bg-gradient-to-r from-orange-500 to-rose-500 px-5 py-4 text-white shadow-md">
          <div className="flex-1 min-w-0">
            <p className="font-bold text-sm leading-snug">Option Charges spéciales non activée.</p>
            <p className="text-sm opacity-90 mt-0.5">
              Les clés de répartition spéciales font partie de l&apos;option payante <strong>Charges spéciales</strong>.
            </p>
          </div>
          <Link
            href="/abonnement"
            className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-sm font-bold text-orange-600 hover:bg-orange-50 transition-colors shadow-sm whitespace-nowrap"
          >
            L&apos;activer depuis l&apos;abonnement
          </Link>
        </div>
      )}

      <CoproSettingsPanel
        key={`${copro.id}:${JSON.stringify(lots ?? [])}:${copro.nom}:${copro.adresse}:${copro.code_postal}:${copro.ville}`}
        copropriete={copro}
        initialLots={lots ?? []}
        coproMap={coproMap}
        specialChargesEnabled={specialChargesEnabled}
      />
    </div>
  );
}
