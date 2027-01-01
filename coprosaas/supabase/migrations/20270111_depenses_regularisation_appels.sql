-- ============================================================
-- Appels de fonds, dépenses et régularisation : corrections de calcul
--
-- À appliquer AVANT de déployer le code qui l'accompagne (compatible avec
-- l'ancien code). Le verrouillage des écritures directes est dans
-- 20270111_verrouillage_depenses_regularisation_APRES_DEPLOIEMENT.sql.
-- Suppose 20270104 appliquée.
--
-- 1. appels_de_fonds.exercice (facultatif ; à défaut, année de l'échéance).
-- 2. Émission : un impayé déjà réclamé sur une ligne ouverte n'est plus reporté.
-- 3. Annulation : les paiements d'un appel annulé redeviennent un avoir.
-- 4. Clôture : refus d'un exercice vide ; « remboursement direct » soldé.
-- 5. Un exercice clôturé ne peut plus être rouvert ni ses lignes modifiées.
-- 6. Dépenses et répartitions écrites en une seule transaction.
-- ============================================================

BEGIN;

ALTER TABLE public.appels_de_fonds
  ADD COLUMN IF NOT EXISTS exercice smallint CHECK (exercice BETWEEN 2000 AND 2100);

COMMENT ON COLUMN public.appels_de_fonds.exercice IS
  'Exercice comptable de l''appel. NULL = année de la date d''échéance.';


-- ── Annulation : la dette de l'appel disparaît, les paiements restent acquis ──

CREATE OR REPLACE FUNCTION public.appel_annuler_ecritures(
  p_appel public.appels_de_fonds,
  p_actor uuid,
  p_metadata jsonb,
  p_repli boolean
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v record;
  v_delta numeric;
  v_debite boolean;
  v_compte text := public.appel_compte(p_appel);
BEGIN
  FOR v IN
    WITH paiements AS (
      -- Les mouvements reconstitués après coup n'ont jamais modifié le solde.
      SELECT DISTINCT e.coproprietaire_id
      FROM public.coproprietaire_balance_events e
      WHERE e.source_id = p_appel.id AND e.source_type IN ('payment_received', 'payment_cancelled')
        AND e.metadata ->> 'backfilled' IS DISTINCT FROM 'true'
    ), lignes AS (
      SELECT l.coproprietaire_id,
             SUM(l.montant_du - COALESCE(l.regularisation_ajustement, 0))::numeric AS quote_part,
             BOOL_OR(NOT l.paye) AS impaye,
             SUM(l.part_fonds_travaux) AS fonds_travaux,
             SUM(CASE WHEN l.part_fonds_travaux IS NULL THEN NULL
                      ELSE l.montant_du - COALESCE(l.regularisation_ajustement, 0) END)::numeric AS quote_part_suivie
      FROM public.lignes_appels_de_fonds l
      WHERE l.appel_de_fonds_id = p_appel.id AND l.coproprietaire_id IS NOT NULL
      GROUP BY l.coproprietaire_id
    ), journal AS (
      SELECT e.coproprietaire_id, SUM(e.amount) AS ecrit
      FROM public.coproprietaire_balance_events e
      WHERE e.source_id = p_appel.id AND e.source_type IN ('appel_publication', 'appel_suppression')
      GROUP BY e.coproprietaire_id
    )
    SELECT coproprietaire_id, l.quote_part, l.impaye, l.fonds_travaux, l.quote_part_suivie,
           j.ecrit, p.coproprietaire_id IS NOT NULL AS avec_paiement
    FROM lignes l
    FULL JOIN journal j USING (coproprietaire_id)
    LEFT JOIN paiements p USING (coproprietaire_id)
    ORDER BY coproprietaire_id
  LOOP
    -- Sans écriture connue, une quote-part impayée ou payée par un mouvement réel avait été débitée.
    -- Une ligne « réputée réglée » à l'import ne l'a jamais été.
    v_debite := v.ecrit IS NOT NULL OR (p_repli AND (COALESCE(v.impaye, false) OR v.avec_paiement));
    v_delta := -ROUND(COALESCE(v.ecrit, CASE WHEN v_debite THEN v.quote_part ELSE 0 END, 0), 2);
    PERFORM public.appel_ecrire(
      p_appel, v.coproprietaire_id, v_delta, 'appel_suppression', CURRENT_DATE,
      'Annulation d''appel de fonds — ' || p_appel.titre, p_metadata, p_actor,
      CASE
        WHEN NOT v_debite THEN NULL
        WHEN v_compte = 'fonds_travaux' THEN v_delta + (v.quote_part_suivie - v.fonds_travaux)
        ELSE -v.fonds_travaux
      END
    );
  END LOOP;
END;
$$;


-- ── Émission ────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.publier_appel(p_appel_id uuid, p_user_id uuid, p_lignes jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_appel public.appels_de_fonds%ROWTYPE;
  v record;
  v_cloture timestamptz;
  v_premier boolean := false;
  v_reporter boolean;
  v_solde numeric;
  v_ouvert numeric;
  v_residuel numeric;
  v_quote_part numeric;
  v_montant_du numeric;
  v_report numeric;
  v_part_ft numeric;
  v_report_applique boolean := false;
  v_today date := (now() AT TIME ZONE 'Europe/Paris')::date;
BEGIN
  v_appel := public.appel_verrouiller(p_appel_id, p_user_id);
  IF v_appel.statut <> 'brouillon' THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
  PERFORM public.appel_verifier_lignes(v_appel, p_lignes);
  -- Deux émissions simultanées d'une même copropriété ne doivent pas reporter deux fois le solde.
  PERFORM 1 FROM public.coproprietes WHERE id = v_appel.copropriete_id FOR UPDATE;

  DELETE FROM public.lignes_appels_de_fonds WHERE appel_de_fonds_id = p_appel_id;

  SELECT MAX(cloture_at) INTO v_cloture
  FROM public.exercices
  WHERE copropriete_id = v_appel.copropriete_id AND statut = 'cloture';

  IF v_cloture IS NOT NULL THEN
    -- created_at couvre un appel émis par l'ancien code après la reprise de published_at.
    v_premier := NOT EXISTS (
      SELECT 1 FROM public.appels_de_fonds a
      WHERE a.copropriete_id = v_appel.copropriete_id AND a.id <> p_appel_id
        AND a.statut IN ('publie', 'confirme')
        AND COALESCE(a.published_at, CASE WHEN a.statut = 'publie' THEN a.created_at END) > v_cloture
    );
  END IF;

  FOR v IN
    WITH nouvelles AS (
      SELECT x.coproprietaire_id, x.lot_id, ROUND(x.montant, 2) AS montant, x.montant_fonds_travaux
      FROM jsonb_to_recordset(p_lignes) AS x(coproprietaire_id uuid, lot_id uuid, montant numeric, montant_fonds_travaux numeric)
    ), journal AS (
      SELECT e.coproprietaire_id, SUM(e.amount) AS ecrit
      FROM public.coproprietaire_balance_events e
      WHERE e.source_id = p_appel_id AND e.source_type IN ('appel_publication', 'appel_suppression')
      GROUP BY e.coproprietaire_id
    )
    SELECT coproprietaire_id, n.lot_id, n.montant, n.montant_fonds_travaux, COALESCE(j.ecrit, 0) AS ecrit
    FROM nouvelles n FULL JOIN journal j USING (coproprietaire_id)
    ORDER BY coproprietaire_id
  LOOP
    -- Reste d'une ancienne tentative interrompue pour un copropriétaire qui n'est plus concerné.
    IF v.montant IS NULL THEN
      PERFORM public.appel_ecrire(
        v_appel, v.coproprietaire_id, -v.ecrit, 'appel_suppression', CURRENT_DATE,
        'Correction avant émission — ' || v_appel.titre,
        jsonb_build_object('appelId', p_appel_id), p_user_id, NULL
      );
      CONTINUE;
    END IF;

    SELECT ROUND(COALESCE(solde, 0)::numeric, 2) - v.ecrit INTO v_solde
    FROM public.coproprietaires WHERE id = v.coproprietaire_id FOR UPDATE;

    -- Les lignes encore impayées sont déjà réclamées (et relancées) : ne reporter que le reste.
    SELECT COALESCE(SUM(l.montant_du), 0)::numeric INTO v_ouvert
    FROM public.lignes_appels_de_fonds l
    JOIN public.appels_de_fonds a ON a.id = l.appel_de_fonds_id
    WHERE l.coproprietaire_id = v.coproprietaire_id AND a.id <> p_appel_id
      AND a.statut IN ('publie', 'confirme') AND NOT l.paye AND l.montant_du > 0;
    v_residuel := ROUND(v_solde - v_ouvert, 2);

    v_quote_part := v.montant;
    -- Report : premier appel après clôture ; ensuite, avoir pas encore épuisé (dont celui
    -- né d'une annulation) ou report porté par un appel annulé depuis.
    v_reporter := v_premier
      OR (v_residuel < 0 AND EXISTS (
        SELECT 1
        FROM public.lignes_appels_de_fonds l
        JOIN public.appels_de_fonds a ON a.id = l.appel_de_fonds_id
        WHERE l.coproprietaire_id = v.coproprietaire_id
          AND (
            (a.statut = 'annulee' AND (l.paye OR l.regularisation_ajustement <> 0))
            OR (a.statut IN ('publie', 'confirme')
              AND COALESCE(a.published_at, CASE WHEN a.statut = 'publie' THEN a.created_at END) > v_cloture
              AND l.montant_du <= 0 AND l.regularisation_ajustement < 0)
          )
      ))
      OR (v_residuel > 0 AND EXISTS (
        SELECT 1
        FROM public.lignes_appels_de_fonds l
        JOIN public.appels_de_fonds a ON a.id = l.appel_de_fonds_id
        WHERE l.coproprietaire_id = v.coproprietaire_id
          AND a.statut = 'annulee' AND NOT l.paye AND l.regularisation_ajustement > 0
      ));
    v_montant_du := CASE WHEN v_reporter THEN GREATEST(ROUND(v_quote_part + v_residuel, 2), 0) ELSE v_quote_part END;
    v_report := ROUND(v_montant_du - v_quote_part, 2);
    v_report_applique := v_report_applique OR v_report <> 0;
    v_part_ft := public.appel_part_fonds_travaux(v_appel, v_quote_part, v.montant_fonds_travaux);
    -- La fraction couverte par un crédit est déjà réglée : elle n'est pas due au fonds de travaux.
    IF v_montant_du < v_quote_part THEN
      v_part_ft := ROUND(v_part_ft * v_montant_du / v_quote_part, 2);
    END IF;

    INSERT INTO public.lignes_appels_de_fonds (
      appel_de_fonds_id, coproprietaire_id, lot_id, montant_du,
      regularisation_ajustement, paye, date_paiement, part_fonds_travaux
    ) VALUES (
      p_appel_id, v.coproprietaire_id, v.lot_id, v_montant_du,
      v_report, v_montant_du = 0, CASE WHEN v_montant_du = 0 THEN v_today END, v_part_ft
    );

    PERFORM public.appel_ecrire(
      v_appel, v.coproprietaire_id, v_quote_part - v.ecrit, 'appel_publication', v_appel.date_echeance,
      'Publication d''appel de fonds — ' || v_appel.titre,
      jsonb_build_object('appelId', p_appel_id, 'lotId', v.lot_id, 'montantDu', v_montant_du, 'regularisationAjustement', v_report),
      p_user_id,
      CASE public.appel_compte(v_appel)
        WHEN 'mixte' THEN v_part_ft
        -- Le compte dédié reçoit déjà le mouvement de solde : ne viser que le complément.
        WHEN 'fonds_travaux' THEN v_part_ft - v.ecrit
      END
    );
  END LOOP;

  UPDATE public.appels_de_fonds SET statut = 'publie', published_at = now() WHERE id = p_appel_id;
  RETURN jsonb_build_object('report', v_report_applique);
END;
$$;


-- ── Création : avec l'exercice facultatif ───────────────────

CREATE OR REPLACE FUNCTION public.creer_appels(p_user_id uuid, p_copropriete_id uuid, p_appels jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v record;
  v_id uuid;
  v_ids jsonb := '[]'::jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.coproprietes WHERE id = p_copropriete_id AND syndic_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'APPEL_ACCESS_DENIED';
  END IF;
  IF p_appels IS NULL OR jsonb_typeof(p_appels) <> 'array'
    OR jsonb_array_length(p_appels) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;

  FOR v IN
    SELECT x.*
    FROM jsonb_array_elements(p_appels) WITH ORDINALITY AS e(valeur, rang),
         jsonb_to_record(e.valeur) AS x(
           titre text, montant_total numeric, montant_fonds_travaux numeric, date_echeance date,
           description text, ag_resolution_id uuid, type_appel text, lignes jsonb, exercice smallint
         )
    ORDER BY e.rang
  LOOP
    IF NULLIF(BTRIM(v.titre), '') IS NULL OR v.date_echeance IS NULL
      OR COALESCE(v.montant_total, 0) <= 0
      OR COALESCE(v.montant_fonds_travaux, 0) NOT BETWEEN 0 AND v.montant_total
      OR (v.ag_resolution_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.resolutions r
        JOIN public.assemblees_generales a ON a.id = r.ag_id
        WHERE r.id = v.ag_resolution_id AND a.copropriete_id = p_copropriete_id
      )) THEN
      RAISE EXCEPTION 'INVALID_INPUT';
    END IF;

    INSERT INTO public.appels_de_fonds (
      copropriete_id, titre, montant_total, montant_fonds_travaux, date_echeance,
      description, ag_resolution_id, type_appel, statut, created_by, exercice
    ) VALUES (
      p_copropriete_id, BTRIM(v.titre), v.montant_total, COALESCE(v.montant_fonds_travaux, 0), v.date_echeance,
      v.description, v.ag_resolution_id, v.type_appel, 'brouillon', p_user_id, v.exercice
    ) RETURNING id INTO v_id;

    IF jsonb_typeof(v.lignes) = 'array' THEN
      PERFORM public.importer_appel(v_id, p_user_id, v.lignes);
    END IF;
    v_ids := v_ids || to_jsonb(v_id);
  END LOOP;

  RETURN v_ids;
END;
$$;


-- ── Clôture d'un exercice ───────────────────────────────────

CREATE OR REPLACE FUNCTION public.cloturer_regularisation_exercice(p_exercice_id uuid)
RETURNS TABLE (copropriete_id uuid, updated_rows integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_copropriete_id uuid;
  v_annee integer;
  v record;
  v_total numeric;
  v_solde numeric;
  v_apres numeric;
  v_lignes integer := 0;
  v_today date := (now() AT TIME ZONE 'Europe/Paris')::date;
BEGIN
  UPDATE public.exercices AS e
  SET statut = 'cloture',
      cloture_at = COALESCE(e.cloture_at, now())
  WHERE e.id = p_exercice_id
    AND e.statut <> 'cloture'
  RETURNING e.copropriete_id, e.annee
  INTO v_copropriete_id, v_annee;

  IF v_copropriete_id IS NULL THEN
    RAISE EXCEPTION 'EXERCICE_ALREADY_CLOSED_OR_MISSING';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.regularisation_lignes rl
    WHERE rl.exercice_id = p_exercice_id
      AND (rl.montant_appele <> 0 OR rl.montant_reel <> 0 OR rl.solde_reprise <> 0)
  ) THEN
    RAISE EXCEPTION 'REGULARISATION_VIDE';
  END IF;

  FOR v IN
    SELECT rl.coproprietaire_id,
           COALESCE(SUM(rl.balance), 0)::numeric AS total,
           BOOL_OR(rl.mode = 'remboursement') AS rembourse
    FROM public.regularisation_lignes rl
    WHERE rl.exercice_id = p_exercice_id
    GROUP BY rl.coproprietaire_id
    ORDER BY rl.coproprietaire_id
  LOOP
    v_total := ROUND(v.total, 2);
    CONTINUE WHEN ABS(v_total) < 0.005;

    SELECT ROUND(COALESCE(c.solde, 0)::numeric, 2) INTO v_solde
    FROM public.coproprietaires c WHERE c.id = v.coproprietaire_id FOR UPDATE;
    CONTINUE WHEN NOT FOUND;

    v_apres := ROUND(v_solde + v_total, 2);
    INSERT INTO public.coproprietaire_balance_events (
      copropriete_id, coproprietaire_id, event_date, source_type, account_type, label,
      amount, balance_before, balance_after, source_id, metadata, created_at
    ) VALUES (
      v_copropriete_id, v.coproprietaire_id, v_today, 'regularisation_closure', 'regularisation',
      'Clôture de régularisation ' || COALESCE(v_annee::text, ''),
      v_total, v_solde, v_apres, p_exercice_id,
      jsonb_build_object('exercice_id', p_exercice_id, 'annee', v_annee), clock_timestamp()
    );

    -- Trop-perçu remboursé directement : il ne reste pas en avoir sur le compte.
    IF v.rembourse AND v_total < 0 THEN
      INSERT INTO public.coproprietaire_balance_events (
        copropriete_id, coproprietaire_id, event_date, source_type, account_type, label,
        amount, balance_before, balance_after, source_id, metadata, created_at
      ) VALUES (
        v_copropriete_id, v.coproprietaire_id, v_today, 'regularisation_closure', 'regularisation',
        'Remboursement du trop-perçu ' || COALESCE(v_annee::text, ''),
        -v_total, v_apres, v_solde, p_exercice_id,
        jsonb_build_object('exercice_id', p_exercice_id, 'annee', v_annee, 'remboursement', true), clock_timestamp()
      );
      v_apres := v_solde;
    END IF;

    UPDATE public.coproprietaires SET solde = v_apres WHERE id = v.coproprietaire_id;
    v_lignes := v_lignes + 1;
  END LOOP;

  copropriete_id := v_copropriete_id;
  updated_rows := v_lignes;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.cloturer_regularisation_exercice(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cloturer_regularisation_exercice(uuid) TO service_role;


-- ── Un exercice clôturé reste clôturé ───────────────────────
-- Pas de déclencheur sur DELETE : la suppression d'une copropriété ou d'un
-- copropriétaire doit continuer à supprimer en cascade.

CREATE OR REPLACE FUNCTION public.exercice_interdire_reouverture()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF OLD.statut = 'cloture' AND (
    NEW.statut <> 'cloture' OR NEW.annee <> OLD.annee OR NEW.copropriete_id <> OLD.copropriete_id
  ) THEN
    RAISE EXCEPTION 'EXERCICE_CLOTURE';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS exercice_interdire_reouverture ON public.exercices;
CREATE TRIGGER exercice_interdire_reouverture
  BEFORE UPDATE ON public.exercices
  FOR EACH ROW EXECUTE FUNCTION public.exercice_interdire_reouverture();

CREATE OR REPLACE FUNCTION public.regularisation_ligne_verrouillee()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.exercices WHERE id = NEW.exercice_id AND statut = 'cloture') THEN
    RAISE EXCEPTION 'EXERCICE_CLOTURE';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS regularisation_ligne_verrouillee ON public.regularisation_lignes;
CREATE TRIGGER regularisation_ligne_verrouillee
  BEFORE INSERT OR UPDATE ON public.regularisation_lignes
  FOR EACH ROW EXECUTE FUNCTION public.regularisation_ligne_verrouillee();


-- ── Dépenses : écriture atomique (serveur uniquement) ───────
-- jsonb_populate_record reprend les types réels des colonnes.

CREATE OR REPLACE FUNCTION public.depense_verifier_exercice(p_copropriete_id uuid, p_date date)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.exercices
    WHERE copropriete_id = p_copropriete_id AND statut = 'cloture'
      AND annee = EXTRACT(YEAR FROM p_date)::integer
  ) THEN
    RAISE EXCEPTION 'EXERCICE_CLOTURE';
  END IF;
END;
$$;

-- p_depense_id NULL = création. p_repartition NULL = répartition conservée.
-- La clé « piece_jointe_url » absente conserve le justificatif existant.
CREATE OR REPLACE FUNCTION public.enregistrer_depense(
  p_user_id uuid,
  p_copropriete_id uuid,
  p_depense_id uuid,
  p_depense jsonb,
  p_repartition jsonb
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_ancienne public.depenses%ROWTYPE;
  v public.depenses%ROWTYPE;
  v_id uuid := p_depense_id;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.coproprietes WHERE id = p_copropriete_id AND syndic_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'DEPENSE_ACCESS_DENIED';
  END IF;

  IF p_depense_id IS NOT NULL THEN
    SELECT * INTO v_ancienne FROM public.depenses
    WHERE id = p_depense_id AND copropriete_id = p_copropriete_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'DEPENSE_NOT_FOUND'; END IF;
    PERFORM public.depense_verifier_exercice(p_copropriete_id, v_ancienne.date_depense::date);
    v := jsonb_populate_record(v_ancienne, p_depense);
  ELSE
    v := jsonb_populate_record(NULL::public.depenses, p_depense);
  END IF;
  PERFORM public.depense_verifier_exercice(p_copropriete_id, v.date_depense::date);

  IF p_depense_id IS NULL THEN
    INSERT INTO public.depenses (
      copropriete_id, titre, categorie, montant, date_depense, description,
      piece_jointe_url, repartition_type, repartition_cible, created_by
    ) VALUES (
      p_copropriete_id, v.titre, v.categorie, v.montant, v.date_depense, v.description,
      v.piece_jointe_url, v.repartition_type, v.repartition_cible, p_user_id
    ) RETURNING id INTO v_id;
  ELSE
    UPDATE public.depenses
    SET titre = v.titre, categorie = v.categorie, montant = v.montant, date_depense = v.date_depense,
        description = v.description, piece_jointe_url = v.piece_jointe_url,
        repartition_type = v.repartition_type, repartition_cible = v.repartition_cible
    WHERE id = p_depense_id;
  END IF;

  IF p_repartition IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM jsonb_to_recordset(p_repartition) AS x(coproprietaire_id uuid)
      WHERE NOT EXISTS (
        SELECT 1 FROM public.coproprietaires c
        WHERE c.id = x.coproprietaire_id AND c.copropriete_id = p_copropriete_id
      )
    ) THEN
      RAISE EXCEPTION 'INVALID_REPARTITION';
    END IF;

    DELETE FROM public.repartitions_depenses WHERE depense_id = v_id;
    INSERT INTO public.repartitions_depenses (depense_id, coproprietaire_id, lot_id, montant_du, paye)
    SELECT v_id, x.coproprietaire_id, x.lot_id, x.montant_du, false
    FROM jsonb_populate_recordset(NULL::public.repartitions_depenses, p_repartition) AS x;
  END IF;

  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.supprimer_depense(p_user_id uuid, p_depense_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v public.depenses%ROWTYPE;
BEGIN
  SELECT * INTO v FROM public.depenses WHERE id = p_depense_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DEPENSE_NOT_FOUND'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.coproprietes WHERE id = v.copropriete_id AND syndic_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'DEPENSE_ACCESS_DENIED';
  END IF;
  PERFORM public.depense_verifier_exercice(v.copropriete_id, v.date_depense::date);

  DELETE FROM public.repartitions_depenses WHERE depense_id = p_depense_id;
  DELETE FROM public.depenses WHERE id = p_depense_id;
  RETURN v.copropriete_id;
END;
$$;

DO $$
DECLARE
  f regprocedure;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN (
      'appel_annuler_ecritures', 'publier_appel', 'creer_appels',
      'exercice_interdire_reouverture', 'regularisation_ligne_verrouillee',
      'depense_verifier_exercice', 'enregistrer_depense', 'supprimer_depense'
    )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;

COMMIT;
