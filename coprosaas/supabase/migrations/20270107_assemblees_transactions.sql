-- ============================================================
-- Assemblées générales : opérations serveur atomiques
--
-- À appliquer AVANT le déploiement du code (compatible avec l'ancien).
-- Le verrouillage des écritures directes est dans 20270108, à appliquer APRÈS.
-- Suppose 20270106 appliquée.
-- ============================================================

BEGIN;

ALTER TABLE public.resolutions
  ADD COLUMN IF NOT EXISTS resultat jsonb;
ALTER TABLE public.assemblees_generales
  ADD COLUMN IF NOT EXISTS convocation_recommandee_le date;

-- Ajoute le vote par correspondance aux statuts de présence.
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.ag_presences'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%statut%'
  LOOP
    EXECUTE format('ALTER TABLE public.ag_presences DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE public.ag_presences ADD CONSTRAINT ag_presences_statut_check
    CHECK (statut IN ('present', 'represente', 'correspondance', 'absent'));
END $$;


CREATE OR REPLACE FUNCTION public.ag_verrouiller(p_ag_id uuid, p_user_id uuid)
RETURNS public.assemblees_generales
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_ag public.assemblees_generales%ROWTYPE;
BEGIN
  SELECT * INTO v_ag FROM public.assemblees_generales WHERE id = p_ag_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'AG_NOT_FOUND'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.coproprietes WHERE id = v_ag.copropriete_id AND syndic_id = p_user_id) THEN
    RAISE EXCEPTION 'AG_ACCESS_DENIED';
  END IF;
  RETURN v_ag;
END;
$$;

-- Feuille de présence ; p_lancer démarre l'assemblée.
CREATE OR REPLACE FUNCTION public.ag_enregistrer_presences(p_ag_id uuid, p_user_id uuid, p_presences jsonb, p_lancer boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_ag public.assemblees_generales%ROWTYPE;
BEGIN
  v_ag := public.ag_verrouiller(p_ag_id, p_user_id);
  IF v_ag.statut <> (CASE WHEN p_lancer THEN 'planifiee' ELSE 'en_cours' END) THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
  IF p_presences IS NULL OR jsonb_typeof(p_presences) <> 'array' OR jsonb_array_length(p_presences) = 0 THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_presences) AS x(coproprietaire_id uuid, represente_par_id uuid)
    WHERE NOT EXISTS (SELECT 1 FROM public.coproprietaires c WHERE c.id = x.coproprietaire_id AND c.copropriete_id = v_ag.copropriete_id)
      OR (x.represente_par_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.coproprietaires c WHERE c.id = x.represente_par_id AND c.copropriete_id = v_ag.copropriete_id))
  ) THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;

  DELETE FROM public.ag_presences WHERE ag_id = p_ag_id;
  INSERT INTO public.ag_presences (ag_id, coproprietaire_id, statut, represente_par_id, represente_par_nom)
  SELECT p_ag_id, x.coproprietaire_id, x.statut, x.represente_par_id, x.represente_par_nom
  FROM jsonb_to_recordset(p_presences) AS x(coproprietaire_id uuid, statut text, represente_par_id uuid, represente_par_nom text);

  IF p_lancer THEN
    UPDATE public.assemblees_generales SET statut = 'en_cours' WHERE id = p_ag_id;
  END IF;
END;
$$;

-- Résultat d'une résolution et votes individuels, en une seule transaction.
-- p_champs : statut, voix_*, resultat, puis champs facultatifs saisis en séance.
CREATE OR REPLACE FUNCTION public.ag_enregistrer_vote(
  p_ag_id uuid, p_resolution_id uuid, p_user_id uuid, p_votes jsonb, p_champs jsonb
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_ag public.assemblees_generales%ROWTYPE;
  v_res public.resolutions%ROWTYPE;
  v_new public.resolutions%ROWTYPE;
BEGIN
  v_ag := public.ag_verrouiller(p_ag_id, p_user_id);
  IF v_ag.statut <> 'en_cours' THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
  SELECT * INTO v_res FROM public.resolutions WHERE id = p_resolution_id AND ag_id = p_ag_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RESOLUTION_NOT_FOUND'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(COALESCE(p_votes, '[]')) AS x(coproprietaire_id uuid)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.ag_presences p
      WHERE p.ag_id = p_ag_id AND p.coproprietaire_id = x.coproprietaire_id AND p.statut <> 'absent'
    )
  ) THEN
    RAISE EXCEPTION 'VOTANT_ABSENT';
  END IF;

  DELETE FROM public.votes_coproprietaires WHERE resolution_id = p_resolution_id;
  INSERT INTO public.votes_coproprietaires (resolution_id, coproprietaire_id, vote)
  SELECT p_resolution_id, x.coproprietaire_id, x.vote
  FROM jsonb_populate_recordset(NULL::public.votes_coproprietaires, COALESCE(p_votes, '[]')) AS x;

  v_new := jsonb_populate_record(v_res, p_champs);
  UPDATE public.resolutions SET
    statut = v_new.statut,
    voix_pour = v_new.voix_pour,
    voix_contre = v_new.voix_contre,
    voix_abstention = v_new.voix_abstention,
    resultat = v_new.resultat,
    designation_resultats = v_new.designation_resultats,
    date_fin_mandat = v_new.date_fin_mandat,
    budget_postes = v_new.budget_postes,
    fonds_travaux_montant = v_new.fonds_travaux_montant
  WHERE id = p_resolution_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.ag_cloturer(p_ag_id uuid, p_user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_ag public.assemblees_generales%ROWTYPE;
BEGIN
  v_ag := public.ag_verrouiller(p_ag_id, p_user_id);
  IF v_ag.statut <> 'en_cours' THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.resolutions WHERE ag_id = p_ag_id)
    OR EXISTS (SELECT 1 FROM public.resolutions WHERE ag_id = p_ag_id AND statut NOT IN ('approuvee', 'refusee', 'reportee')) THEN
    RAISE EXCEPTION 'RESOLUTIONS_EN_ATTENTE';
  END IF;
  UPDATE public.assemblees_generales SET statut = 'terminee' WHERE id = p_ag_id;
END;
$$;

-- Retourne le statut précédent. Une assemblée tenue ne s'annule pas.
CREATE OR REPLACE FUNCTION public.ag_annuler(p_ag_id uuid, p_user_id uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_ag public.assemblees_generales%ROWTYPE;
BEGIN
  v_ag := public.ag_verrouiller(p_ag_id, p_user_id);
  IF v_ag.statut NOT IN ('planifiee', 'en_cours') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
  UPDATE public.assemblees_generales SET statut = 'annulee' WHERE id = p_ag_id;
  RETURN v_ag.statut;
END;
$$;

DO $$
DECLARE
  f regprocedure;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('ag_verrouiller', 'ag_enregistrer_presences', 'ag_enregistrer_vote', 'ag_cloturer', 'ag_annuler')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;


-- ── Lecture : les brouillons restent internes au syndic ─────
DROP POLICY IF EXISTS "syndic_all_assemblees_generales" ON public.assemblees_generales;
DROP POLICY IF EXISTS "coproprietaires_select_assemblees" ON public.assemblees_generales;
DROP POLICY IF EXISTS "assemblees_generales_select" ON public.assemblees_generales;
DROP POLICY IF EXISTS "assemblees_generales_syndic_insert" ON public.assemblees_generales;
DROP POLICY IF EXISTS "assemblees_generales_syndic_update" ON public.assemblees_generales;
DROP POLICY IF EXISTS "assemblees_generales_syndic_delete" ON public.assemblees_generales;

CREATE POLICY "assemblees_generales_select" ON public.assemblees_generales FOR SELECT
  USING (
    copropriete_id IN (SELECT id FROM public.coproprietes WHERE syndic_id = (select auth.uid()))
    OR (statut <> 'creation' AND copropriete_id IN (SELECT get_user_copropriete_ids()))
  );
CREATE POLICY "assemblees_generales_syndic_insert" ON public.assemblees_generales FOR INSERT
  WITH CHECK (copropriete_id IN (SELECT id FROM public.coproprietes WHERE syndic_id = (select auth.uid())));
CREATE POLICY "assemblees_generales_syndic_update" ON public.assemblees_generales FOR UPDATE
  USING (copropriete_id IN (SELECT id FROM public.coproprietes WHERE syndic_id = (select auth.uid())));
CREATE POLICY "assemblees_generales_syndic_delete" ON public.assemblees_generales FOR DELETE
  USING (copropriete_id IN (SELECT id FROM public.coproprietes WHERE syndic_id = (select auth.uid())));

DROP POLICY IF EXISTS "syndic_all_resolutions" ON public.resolutions;
DROP POLICY IF EXISTS "coproprietaires_select_resolutions" ON public.resolutions;
DROP POLICY IF EXISTS "resolutions_select" ON public.resolutions;
DROP POLICY IF EXISTS "resolutions_syndic_insert" ON public.resolutions;
DROP POLICY IF EXISTS "resolutions_syndic_update" ON public.resolutions;
DROP POLICY IF EXISTS "resolutions_syndic_delete" ON public.resolutions;

-- La sous-requête applique la politique ci-dessus : brouillons masqués aux membres.
CREATE POLICY "resolutions_select" ON public.resolutions FOR SELECT
  USING (ag_id IN (SELECT id FROM public.assemblees_generales));
CREATE POLICY "resolutions_syndic_insert" ON public.resolutions FOR INSERT
  WITH CHECK (ag_id IN (SELECT id FROM public.assemblees_generales
    WHERE copropriete_id IN (SELECT id FROM public.coproprietes WHERE syndic_id = (select auth.uid()))));
CREATE POLICY "resolutions_syndic_update" ON public.resolutions FOR UPDATE
  USING (ag_id IN (SELECT id FROM public.assemblees_generales
    WHERE copropriete_id IN (SELECT id FROM public.coproprietes WHERE syndic_id = (select auth.uid()))));
CREATE POLICY "resolutions_syndic_delete" ON public.resolutions FOR DELETE
  USING (ag_id IN (SELECT id FROM public.assemblees_generales
    WHERE copropriete_id IN (SELECT id FROM public.coproprietes WHERE syndic_id = (select auth.uid()))));

COMMIT;
