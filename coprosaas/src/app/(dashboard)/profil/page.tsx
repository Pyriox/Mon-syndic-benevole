// ============================================================
// Page : Profil du syndic
// - Sécurité (email, mot de passe)
// - Identité liée à la copropriété en cours
// - Statut de copropriétaire (lots)
// ============================================================
import type { Metadata } from 'next';
export const metadata: Metadata = { title: 'Mon profil' };

import { createClient, getAuthUser } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import { requireCoproAccess } from '@/lib/supabase/require-copro-access';
import Card, { CardHeader } from '@/components/ui/Card';
import PageHelp from '@/components/ui/PageHelp';
import { ProfilEditActions, ProfilIdentiteEditor, LotsActions, SecurityActions, DeleteAccountSection, EmailPreferencesToggle } from './ProfilActions';
import { User, Building2, Mail, ShieldCheck } from 'lucide-react';

export default async function ProfilPage() {
  const supabase = await createClient();
  const user = await getAuthUser();
  if (!user) redirect('/login');

  const fullName: string = (user.user_metadata?.full_name as string | undefined) ?? '';
  const email: string = user.email ?? '';

  const { role: currentViewRole, selectedCoproId } = await requireCoproAccess();

  const FICHE_COLUMNS = 'id, nom, prenom, raison_sociale, telephone, adresse, complement_adresse, code_postal, ville';

  // Toutes les requêtes sont indépendantes : une seule vague réseau.
  const [
    { data: coproprietes },
    { data: profilePrefs },
    ficheParUserId,
    ficheParEmail,
    { data: fichesUtilisateur },
    coproSelectionnee,
  ] = await Promise.all([
    // Toutes les copropriétés gérées par ce syndic + leurs lots
    supabase
      .from('coproprietes')
      .select('id, nom, lots(id, numero, tantiemes, coproprietaire_id)')
      .eq('syndic_id', user.id)
      .order('nom'),
    // Préférences e-mail
    supabase
      .from('profiles')
      .select('unsubscribe_marketing')
      .eq('id', user.id)
      .maybeSingle(),
    // Fiche copropriétaire pour la copropriété en cours : par user_id, sinon par email
    selectedCoproId
      ? supabase
          .from('coproprietaires')
          .select(FICHE_COLUMNS)
          .eq('copropriete_id', selectedCoproId)
          .eq('user_id', user.id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    selectedCoproId
      ? supabase
          .from('coproprietaires')
          .select(FICHE_COLUMNS)
          .eq('copropriete_id', selectedCoproId)
          .eq('email', email)
          .is('user_id', null)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    // Fiches copropriétaire de l'utilisateur (filtrées ensuite sur ses copropriétés)
    supabase
      .from('coproprietaires')
      .select('id, copropriete_id, prenom, nom, telephone')
      .eq('user_id', user.id),
    // Nom de la copropriété sélectionnée (comptes copropriétaires : non syndic_id de la copro)
    selectedCoproId
      ? supabase.from('coproprietes').select('nom').eq('id', selectedCoproId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const unsubscribeMarketing = (profilePrefs as { unsubscribe_marketing: boolean } | null)?.unsubscribe_marketing ?? false;

  // Le profil doit refléter la vue active sélectionnée dans le dashboard.
  const accountRole: 'syndic' | 'copropriétaire' = currentViewRole ?? ((coproprietes ?? []).length > 0 ? 'syndic' : 'copropriétaire');

  const selectedCopro = (coproprietes ?? []).find((c) => c.id === selectedCoproId) ?? null;

  const ficheSelectionnee = ficheParUserId.data ?? ficheParEmail.data ?? null;

  const coproprieteIds = new Set((coproprietes ?? []).map((c) => c.id));
  const fichesSyndic = (fichesUtilisateur ?? []).filter((f) => coproprieteIds.has(f.copropriete_id));

  const selectedCoproNomAffiche: string | null = selectedCopro?.nom ?? coproSelectionnee.data?.nom ?? null;

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      <div>
        <h2 className="text-2xl font-bold text-gray-900">Mon profil</h2>
        <p className="text-gray-500 mt-1">Gérez vos informations et la sécurité de votre compte.</p>
      </div>

      <PageHelp tone="slate">
        Vos coordonnées de profil sont utilisées dans les échanges, invitations et documents liés à votre copropriété ; gardez-les à jour pour faciliter la gestion.
      </PageHelp>

      {/* ---- Mon compte + Identité ---- */}
      <Card>
        <CardHeader
          title="Mon compte"
          description="Connexion et identité copropriétaire"
        />

        {/* Connexion */}
        <div className="space-y-3 mt-4">
          <div className="flex items-center gap-3 text-sm">
            <Mail size={16} className="text-gray-400 shrink-0" />
            <div>
              <p className="text-xs text-gray-400 leading-none mb-0.5">Adresse email</p>
              <p className="font-medium text-gray-900">{email}</p>
            </div>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <ShieldCheck size={16} className="text-blue-500 shrink-0" />
            <div>
              <p className="text-xs text-gray-400 leading-none mb-0.5">Rôle</p>
              <p className="font-medium text-blue-700">{accountRole === 'syndic' ? 'Syndic bénévole' : 'Copropriétaire'}</p>
            </div>
          </div>
        </div>
        <div className="mt-4 pt-4 border-t border-gray-100">
          <SecurityActions currentEmail={email} />
        </div>

        {/* Identité copropriétaire */}
        {selectedCoproNomAffiche ? (
          <div className="mt-6 pt-6 border-t border-gray-200">
            <div className="mb-4">
              <p className="text-sm font-semibold text-gray-900">Mon identité</p>
              <p className="text-xs text-gray-500 mt-0.5">{selectedCoproNomAffiche}</p>
            </div>
            <ProfilIdentiteEditor
              key={ficheSelectionnee?.id ?? 'new'}
              fiche={ficheSelectionnee}
              selectedCoproId={selectedCoproId}
              selectedCoproNom={selectedCoproNomAffiche ?? ''}
              userEmail={email}
              fullName={fullName}
            />
          </div>
        ) : (
          <div className="mt-6 pt-6 border-t border-gray-200">
            <p className="text-sm text-gray-400 italic">Sélectionnez une copropriété pour renseigner votre identité.</p>
          </div>
        )}
      </Card>

      {/* ---- Statut copropriétaire (lots) — syndic uniquement ---- */}
      {accountRole === 'syndic' && (
      <Card>
        <CardHeader
          title="Mon statut de copropriétaire"
          description="En tant que syndic bénévole, liez-vous à vos lots dans chaque copropriété"
        />

        {(coproprietes ?? []).length === 0 ? (
          <p className="text-sm text-gray-400 italic mt-4">
            Aucune copropriété créée. Commencez par ajouter une copropriété.
          </p>
        ) : (
          <div className="space-y-3 mt-4">
            {(coproprietes ?? []).map((copropriete) => {
              const fiche = (fichesSyndic ?? []).find((f) => f.copropriete_id === copropriete.id);
              const lotsArray = Array.isArray(copropriete.lots) ? copropriete.lots : [];
              const myLots = lotsArray.filter((l) => l.coproprietaire_id === fiche?.id);

              return (
                <div
                  key={copropriete.id}
                  className="flex items-center justify-between p-3 bg-gray-50 rounded-xl border border-gray-100"
                >
                  <div className="flex items-center gap-3">
                    <Building2 size={16} className="text-blue-500 shrink-0" />
                    <div>
                      <p className="font-medium text-gray-800 text-sm">{copropriete.nom}</p>
                      {myLots.length > 0 ? (
                        <div className="flex gap-1 mt-1 flex-wrap">
                          {myLots.map((lot) => (
                            <span
                              key={lot.id}
                              className="inline-flex items-center text-xs bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded-full"
                            >
                              Lot {lot.numero}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-gray-400 mt-0.5">Aucun lot associé</p>
                      )}
                    </div>
                  </div>
                  <LotsActions
                    copropriete={{ ...copropriete, lots: lotsArray }}
                    ficheSyndic={fiche}
                    userEmail={email}
                    fullName={fullName}
                  />
                </div>
              );
            })}
          </div>
        )}
      </Card>
      )}
      {/* ---- Préférences e-mail ---- */}
      <Card>
        <CardHeader
          title="Préférences e-mail"
          description="Contrôlez les notifications que vous recevez"
        />
        <div className="mt-4">
          <EmailPreferencesToggle initialValue={unsubscribeMarketing} />
        </div>
      </Card>

      {/* ---- Suppression du compte ---- */}
      <div className="pt-2 border-t border-gray-100 flex items-center justify-between gap-4">
        <p className="text-xs text-gray-400">Supprimer définitivement votre compte et toutes vos données.</p>
        <DeleteAccountSection />
      </div>
    </div>
  );
}
