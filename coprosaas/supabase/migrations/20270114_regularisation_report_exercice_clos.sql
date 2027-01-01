-- ============================================================
-- Régularisation : remboursement, report et exercice clôturé
--
-- Compatible avec le code en place. Suppose 20270104 et 20270111 appliquées.
--
-- 1. « Remboursement direct » : seul ce qui reste en faveur du copropriétaire,
--    après déduction de ce qu'il doit, est enregistré comme remboursé.
-- 2. Premier appel après clôture : apprécié par copropriétaire, pour qu'un appel
--    limité à un groupe ne fasse pas perdre le report des autres.
-- 3. Les appels de charges d'un exercice clôturé ne peuvent plus être créés,
--    émis, annulés ni répartis. Les paiements restent possibles.
-- 4. Colonnes des rappels de brouillons (20260330) absentes en production.
-- ============================================================

BEGIN;

ALTER TABLE public.appels_de_fonds
  ADD COLUMN IF NOT EXISTS rappel_brouillon_j14_at timestamptz,
  ADD COLUMN IF NOT EXISTS rappel_brouillon_j7_at timestamptz,
  ADD COLUMN IF NOT EXISTS rappel_brouillon_j1_urgent_at timestamptz;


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
  v_rembourse numeric;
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

    -- Le trop-perçu compense d'abord ce que le copropriétaire doit encore.
    v_rembourse := CASE WHEN v.rembourse AND v_total < 0
      THEN LEAST(-v_total, GREATEST(-v_apres, 0)) ELSE 0 END;
    IF v_rembourse > 0 THEN
      INSERT INTO public.coproprietaire_balance_events (
        copropriete_id, coproprietaire_id, event_date, source_type, account_type, label,
        amount, balance_before, balance_after, source_id, metadata, created_at
      ) VALUES (
        v_copropriete_id, v.coproprietaire_id, v_today, 'regularisation_closure', 'regularisation',
        'Remboursement du trop-perçu ' || COALESCE(v_annee::text, ''),
        v_rembourse, v_apres, v_apres + v_rembourse, p_exercice_id,
        jsonb_build_object('exercice_id', p_exercice_id, 'annee', v_annee, 'remboursement', true), clock_timestamp()
      );
      v_apres := v_apres + v_rembourse;
    END IF;

    UPDATE public.coproprietaires SET solde = v_apres WHERE id = v.coproprietaire_id;
    v_lignes := v_lignes + 1;
  END LOOP;

  copropriete_id := v_copropriete_id;
  updated_rows := v_lignes;
  RETURN NEXT;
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
  v_premier boolean;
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

    -- Premier appel de ce copropriétaire depuis la clôture.
    -- created_at couvre un appel émis par l'ancien code après la reprise de published_at.
    v_premier := v_cloture IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM public.lignes_appels_de_fonds l
      JOIN public.appels_de_fonds a ON a.id = l.appel_de_fonds_id
      WHERE l.coproprietaire_id = v.coproprietaire_id AND a.id <> p_appel_id
        AND a.statut IN ('publie', 'confirme')
        AND COALESCE(a.published_at, CASE WHEN a.statut = 'publie' THEN a.created_at END) > v_cloture
    );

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


-- ── Appels d'un exercice clôturé ────────────────────────────
-- Pas de déclencheur sur DELETE : la suppression d'une copropriété doit
-- continuer à supprimer en cascade.

CREATE OR REPLACE FUNCTION public.appel_exercice_clos(p_appel public.appels_de_fonds)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  -- Le fonds de travaux n'entre pas dans la régularisation.
  SELECT p_appel.type_appel IS DISTINCT FROM 'fonds_travaux' AND EXISTS (
    SELECT 1 FROM public.exercices
    WHERE copropriete_id = p_appel.copropriete_id AND statut = 'cloture'
      AND annee = COALESCE(p_appel.exercice, EXTRACT(YEAR FROM p_appel.date_echeance)::integer)
  );
$$;

CREATE OR REPLACE FUNCTION public.appel_verrouiller_exercice_clos()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- Envoi d'e-mail, rappels, libellés : sans effet sur la régularisation.
    IF NEW.statut IS NOT DISTINCT FROM OLD.statut
      AND NEW.exercice IS NOT DISTINCT FROM OLD.exercice
      AND NEW.date_echeance IS NOT DISTINCT FROM OLD.date_echeance
      AND NEW.montant_total IS NOT DISTINCT FROM OLD.montant_total THEN
      RETURN NEW;
    END IF;
    IF OLD.statut <> 'brouillon' AND public.appel_exercice_clos(OLD) THEN
      RAISE EXCEPTION 'APPEL_EXERCICE_CLOTURE';
    END IF;
  END IF;
  IF public.appel_exercice_clos(NEW) THEN
    RAISE EXCEPTION 'APPEL_EXERCICE_CLOTURE';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS appel_verrouiller_exercice_clos ON public.appels_de_fonds;
CREATE TRIGGER appel_verrouiller_exercice_clos
  BEFORE INSERT OR UPDATE ON public.appels_de_fonds
  FOR EACH ROW EXECUTE FUNCTION public.appel_verrouiller_exercice_clos();

-- Répartition d'un appel déjà émis (regenerer_appel) : les lignes seules changent.
CREATE OR REPLACE FUNCTION public.ligne_appel_verrouiller_exercice_clos()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.appels_de_fonds a
    WHERE a.id = NEW.appel_de_fonds_id AND public.appel_exercice_clos(a)
  ) THEN
    RAISE EXCEPTION 'APPEL_EXERCICE_CLOTURE';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ligne_appel_verrouiller_exercice_clos ON public.lignes_appels_de_fonds;
CREATE TRIGGER ligne_appel_verrouiller_exercice_clos
  BEFORE INSERT ON public.lignes_appels_de_fonds
  FOR EACH ROW EXECUTE FUNCTION public.ligne_appel_verrouiller_exercice_clos();

REVOKE ALL ON FUNCTION public.appel_exercice_clos(public.appels_de_fonds) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.appel_exercice_clos(public.appels_de_fonds) TO service_role;

COMMIT;
