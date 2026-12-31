-- ============================================================
-- URGENT : fermeture des accès ouverts à tout utilisateur connecté
-- (et, pour invitations, à tout visiteur).
--
-- Compatible avec le code déjà déployé : à appliquer immédiatement.
-- Toutes les politiques des six tables sont supprimées puis recréées,
-- y compris celles créées à la main dans le tableau de bord Supabase.
-- Le service role (routes serveur, crons, admin) n'est pas concerné.
-- ============================================================

BEGIN;

DO $$
DECLARE
  p record;
BEGIN
  FOR p IN
    SELECT policyname, tablename FROM pg_policies
    WHERE schemaname = 'public' AND tablename IN (
      'profiles', 'coproprietes', 'invitations', 'repartitions_depenses',
      'ag_presences', 'votes_coproprietaires'
    )
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, p.tablename);
  END LOOP;
END $$;

ALTER TABLE public.profiles              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coproprietes          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repartitions_depenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ag_presences          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.votes_coproprietaires ENABLE ROW LEVEL SECURITY;


-- ── profiles : chacun le sien ───────────────────────────────
CREATE POLICY "profiles_select_own" ON public.profiles FOR SELECT TO authenticated
  USING (id = (select auth.uid()));
CREATE POLICY "profiles_update_own" ON public.profiles FOR UPDATE TO authenticated
  USING (id = (select auth.uid()))
  WITH CHECK (id = (select auth.uid()));

-- L'e-mail, le rôle et les drapeaux internes ne sont pas modifiables depuis le navigateur.
REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM anon, authenticated;
GRANT UPDATE (prenom, unsubscribe_marketing) ON public.profiles TO authenticated;


-- ── coproprietes : le syndic gère, les membres lisent ───────
CREATE POLICY "coproprietes_select" ON public.coproprietes FOR SELECT TO authenticated
  USING (
    syndic_id = (select auth.uid())
    OR id IN (SELECT get_user_copropriete_ids())
  );
CREATE POLICY "coproprietes_insert" ON public.coproprietes FOR INSERT TO authenticated
  WITH CHECK (syndic_id = (select auth.uid()) AND COALESCE(plan, 'inactif') = 'inactif');
CREATE POLICY "coproprietes_update" ON public.coproprietes FOR UPDATE TO authenticated
  USING (syndic_id = (select auth.uid()))
  WITH CHECK (syndic_id = (select auth.uid()));

-- Abonnement, syndic et champs Stripe : serveur uniquement.
REVOKE INSERT, UPDATE, DELETE ON public.coproprietes FROM anon, authenticated;
GRANT INSERT (nom, adresse, code_postal, ville, syndic_id, plan) ON public.coproprietes TO authenticated;
GRANT UPDATE (nom, adresse, code_postal, ville, onboarding_completed_at) ON public.coproprietes TO authenticated;


-- ── invitations : syndic de la copropriété uniquement ───────
CREATE POLICY "invitations_syndic_select" ON public.invitations FOR SELECT TO authenticated
  USING (copropriete_id IN (SELECT id FROM public.coproprietes WHERE syndic_id = (select auth.uid())));
CREATE POLICY "invitations_syndic_insert" ON public.invitations FOR INSERT TO authenticated
  WITH CHECK (
    created_by = (select auth.uid())
    AND copropriete_id IN (SELECT id FROM public.coproprietes WHERE syndic_id = (select auth.uid()))
  );


-- ── repartitions_depenses ───────────────────────────────────
CREATE POLICY "repartitions_depenses_select" ON public.repartitions_depenses FOR SELECT TO authenticated
  USING (depense_id IN (
    SELECT id FROM public.depenses
    WHERE copropriete_id IN (SELECT id FROM public.coproprietes WHERE syndic_id = (select auth.uid()))
       OR copropriete_id IN (SELECT get_user_copropriete_ids())
  ));
CREATE POLICY "repartitions_depenses_syndic_write" ON public.repartitions_depenses FOR ALL TO authenticated
  USING (depense_id IN (
    SELECT id FROM public.depenses
    WHERE copropriete_id IN (SELECT id FROM public.coproprietes WHERE syndic_id = (select auth.uid()))
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.depenses d
    JOIN public.coproprietes co ON co.id = d.copropriete_id AND co.syndic_id = (select auth.uid())
    JOIN public.coproprietaires c ON c.copropriete_id = d.copropriete_id
    WHERE d.id = depense_id AND c.id = coproprietaire_id
  ));


-- ── ag_presences : membres en lecture, syndic en écriture ───
CREATE POLICY "ag_presences_select" ON public.ag_presences FOR SELECT TO authenticated
  USING (ag_id IN (
    SELECT id FROM public.assemblees_generales
    WHERE copropriete_id IN (SELECT get_user_copropriete_ids())
  ));
CREATE POLICY "ag_presences_syndic" ON public.ag_presences FOR ALL TO authenticated
  USING (ag_id IN (
    SELECT id FROM public.assemblees_generales
    WHERE copropriete_id IN (SELECT id FROM public.coproprietes WHERE syndic_id = (select auth.uid()))
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.assemblees_generales a
    JOIN public.coproprietes co ON co.id = a.copropriete_id AND co.syndic_id = (select auth.uid())
    JOIN public.coproprietaires c ON c.copropriete_id = a.copropriete_id
    WHERE a.id = ag_id AND c.id = coproprietaire_id
  ));


-- ── votes_coproprietaires : syndic, et chacun ses votes ─────
CREATE POLICY "votes_select_own" ON public.votes_coproprietaires FOR SELECT TO authenticated
  USING (coproprietaire_id IN (SELECT id FROM public.coproprietaires WHERE user_id = (select auth.uid())));
CREATE POLICY "votes_syndic" ON public.votes_coproprietaires FOR ALL TO authenticated
  USING (resolution_id IN (
    SELECT r.id FROM public.resolutions r
    JOIN public.assemblees_generales a ON a.id = r.ag_id
    WHERE a.copropriete_id IN (SELECT id FROM public.coproprietes WHERE syndic_id = (select auth.uid()))
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.resolutions r
    JOIN public.assemblees_generales a ON a.id = r.ag_id
    JOIN public.coproprietes co ON co.id = a.copropriete_id AND co.syndic_id = (select auth.uid())
    JOIN public.coproprietaires c ON c.copropriete_id = a.copropriete_id
    WHERE r.id = resolution_id AND c.id = coproprietaire_id
  ));

COMMIT;
