-- ============================================================
-- Appels de fonds : opérations atomiques et lecture restreinte
--
-- À appliquer AVANT de déployer le code qui utilise ces fonctions
-- (compatible avec l'ancien code). Le verrouillage des écritures
-- directes est dans 20270105, à appliquer APRÈS le déploiement.
--
-- 1. Création, émission, import, régénération, paiement et annulation :
--    une seule transaction, verrou sur l'appel, écritures idempotentes.
-- 2. Un copropriétaire ne lit que ses propres lignes et pas les brouillons.
-- ============================================================

ALTER TABLE public.appels_de_fonds
  ADD COLUMN IF NOT EXISTS published_at timestamptz;

UPDATE public.appels_de_fonds
SET published_at = created_at
WHERE published_at IS NULL AND statut IN ('publie', 'confirme');

-- Part « fonds de travaux » de la ligne, hors report. NULL = ligne antérieure, non suivie.
ALTER TABLE public.lignes_appels_de_fonds
  ADD COLUMN IF NOT EXISTS part_fonds_travaux numeric;

-- Anciennes lignes nulles ou négatives (crédit supérieur à la charge) : rien à encaisser.
-- Aucune écriture : le crédit éventuel reste au solde du copropriétaire.
UPDATE public.lignes_appels_de_fonds l
SET paye = true, date_paiement = CURRENT_DATE
FROM public.appels_de_fonds a
WHERE a.id = l.appel_de_fonds_id AND a.statut IN ('publie', 'confirme')
  AND NOT l.paye AND l.montant_du <= 0;


-- ── Fonctions internes ──────────────────────────────────────

CREATE OR REPLACE FUNCTION public.appel_verrouiller(p_appel_id uuid, p_user_id uuid)
RETURNS public.appels_de_fonds
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_appel public.appels_de_fonds%ROWTYPE;
BEGIN
  SELECT * INTO v_appel FROM public.appels_de_fonds WHERE id = p_appel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'APPEL_NOT_FOUND'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.coproprietes WHERE id = v_appel.copropriete_id AND syndic_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'APPEL_ACCESS_DENIED';
  END IF;
  RETURN v_appel;
END;
$$;

CREATE OR REPLACE FUNCTION public.appel_compte(p_appel public.appels_de_fonds)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public
AS $$
  SELECT CASE
    WHEN p_appel.type_appel = 'fonds_travaux' THEN 'fonds_travaux'
    WHEN COALESCE(p_appel.montant_fonds_travaux, 0) > 0 THEN 'mixte'
    ELSE 'principal'
  END;
$$;

CREATE OR REPLACE FUNCTION public.appel_ratio_fonds_travaux(p_appel public.appels_de_fonds)
RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = public
AS $$
  SELECT CASE
    WHEN p_appel.type_appel = 'fonds_travaux' THEN 1::numeric
    WHEN COALESCE(p_appel.montant_total, 0) > 0
      THEN LEAST(COALESCE(p_appel.montant_fonds_travaux, 0)::numeric / p_appel.montant_total::numeric, 1)
    ELSE 0::numeric
  END;
$$;

-- Part « fonds de travaux » d'une quote-part. p_detail est le montant calculé poste par
-- poste (clés de répartition comprises) ; à défaut, prorata du budget de l'appel.
CREATE OR REPLACE FUNCTION public.appel_part_fonds_travaux(
  p_appel public.appels_de_fonds,
  p_quote_part numeric,
  p_detail numeric
)
RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = public
AS $$
  SELECT ROUND(CASE
    WHEN p_appel.type_appel = 'fonds_travaux' OR p_detail IS NULL
      THEN p_quote_part * public.appel_ratio_fonds_travaux(p_appel)
    ELSE LEAST(GREATEST(p_detail, 0), p_quote_part)
  END, 2);
$$;

-- Écrit un mouvement de solde. p_delta_fonds_travaux est la variation attendue de
-- solde_fonds_travaux ; NULL laisse faire apply_coproprietaire_balance_delta.
CREATE OR REPLACE FUNCTION public.appel_ecrire(
  p_appel public.appels_de_fonds,
  p_coproprietaire_id uuid,
  p_delta numeric,
  p_source_type text,
  p_date date,
  p_label text,
  p_metadata jsonb,
  p_actor uuid,
  p_delta_fonds_travaux numeric
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_compte text := public.appel_compte(p_appel);
  v_delta numeric := ROUND(COALESCE(p_delta, 0), 2);
  v_correction numeric;
BEGIN
  PERFORM public.apply_coproprietaire_balance_delta(
    p_coproprietaire_id, v_delta, p_label, p_source_type, p_date,
    NULL, v_compte, p_appel.id, p_metadata, p_actor
  );

  IF p_delta_fonds_travaux IS NULL THEN RETURN; END IF;
  v_correction := ROUND(p_delta_fonds_travaux - CASE WHEN v_compte = 'fonds_travaux' THEN v_delta ELSE 0 END, 2);
  IF v_correction <> 0 THEN
    UPDATE public.coproprietaires
    SET solde_fonds_travaux = ROUND(COALESCE(solde_fonds_travaux, 0) + v_correction, 2)
    WHERE id = p_coproprietaire_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.appel_verifier_lignes(p_appel public.appels_de_fonds, p_lignes jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF p_lignes IS NULL OR jsonb_typeof(p_lignes) <> 'array' OR jsonb_array_length(p_lignes) = 0
    OR COALESCE(p_appel.montant_total, 0) <= 0 THEN
    RAISE EXCEPTION 'INVALID_REPARTITION';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_lignes) AS x(coproprietaire_id uuid, lot_id uuid, montant numeric)
    WHERE x.montant IS NULL OR x.montant < 0
      OR NOT EXISTS (
        SELECT 1 FROM public.coproprietaires c
        WHERE c.id = x.coproprietaire_id AND c.copropriete_id = p_appel.copropriete_id
      )
      OR (x.lot_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.lots l WHERE l.id = x.lot_id AND l.copropriete_id = p_appel.copropriete_id
      ))
  ) OR (
    SELECT COUNT(*) <> COUNT(DISTINCT x.coproprietaire_id)
      OR ABS(SUM(x.montant) - p_appel.montant_total::numeric) > 0.01
    FROM jsonb_to_recordset(p_lignes) AS x(coproprietaire_id uuid, montant numeric)
  ) THEN
    RAISE EXCEPTION 'INVALID_REPARTITION';
  END IF;
END;
$$;

-- Retire la dette d'un appel. Le montant retiré part de ce qui a réellement été
-- écrit au journal (corrige les doubles débits) moins ce qui a été réglé.
-- p_repli : sans écriture connue, considérer que la quote-part de la ligne a été débitée.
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
  v_compte text := public.appel_compte(p_appel);
BEGIN
  FOR v IN
    WITH lignes AS (
      SELECT l.coproprietaire_id,
             SUM(l.montant_du - COALESCE(l.regularisation_ajustement, 0))::numeric AS quote_part,
             SUM(CASE WHEN l.paye AND l.montant_du > 0
                      THEN l.montant_du - COALESCE(l.regularisation_ajustement, 0) ELSE 0 END)::numeric AS regle,
             SUM(CASE WHEN l.paye AND l.montant_du > 0 THEN NULL ELSE l.part_fonds_travaux END) AS fonds_travaux_du,
             SUM(CASE WHEN l.paye AND l.montant_du > 0 OR l.part_fonds_travaux IS NULL THEN NULL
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
    SELECT coproprietaire_id, l.quote_part, COALESCE(l.regle, 0) AS regle,
           l.fonds_travaux_du, l.quote_part_suivie, j.ecrit
    FROM lignes l FULL JOIN journal j USING (coproprietaire_id)
    ORDER BY coproprietaire_id
  LOOP
    v_delta := -ROUND(COALESCE(v.ecrit, CASE WHEN p_repli THEN v.quote_part ELSE 0 END, 0) - v.regle, 2);
    PERFORM public.appel_ecrire(
      p_appel, v.coproprietaire_id, v_delta, 'appel_suppression', CURRENT_DATE,
      'Annulation d''appel de fonds — ' || p_appel.titre, p_metadata, p_actor,
      -- Compte dédié : le mouvement suit le solde, moins la part couverte par un crédit.
      CASE WHEN v_compte = 'fonds_travaux' THEN v_delta + (v.quote_part_suivie - v.fonds_travaux_du)
           ELSE -v.fonds_travaux_du END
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

    v_quote_part := v.montant;
    -- Report sur le premier appel après clôture, puis tant qu'un crédit n'est pas épuisé.
    v_reporter := v_premier OR (v_cloture IS NOT NULL AND v_solde < 0 AND EXISTS (
      SELECT 1
      FROM public.lignes_appels_de_fonds l
      JOIN public.appels_de_fonds a ON a.id = l.appel_de_fonds_id
      WHERE l.coproprietaire_id = v.coproprietaire_id
        AND a.statut IN ('publie', 'confirme')
        AND COALESCE(a.published_at, CASE WHEN a.statut = 'publie' THEN a.created_at END) > v_cloture
        AND l.montant_du <= 0 AND l.regularisation_ajustement < 0
    ));
    v_montant_du := CASE WHEN v_reporter THEN GREATEST(ROUND(v_quote_part + v_solde, 2), 0) ELSE v_quote_part END;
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


-- ── Import d'un appel passé (réputé réglé, sans e-mail) ─────

CREATE OR REPLACE FUNCTION public.importer_appel(p_appel_id uuid, p_user_id uuid, p_lignes jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_appel public.appels_de_fonds%ROWTYPE;
BEGIN
  v_appel := public.appel_verrouiller(p_appel_id, p_user_id);
  IF v_appel.statut <> 'brouillon' THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
  IF v_appel.date_echeance >= (now() AT TIME ZONE 'Europe/Paris')::date THEN RAISE EXCEPTION 'APPEL_NOT_PAST'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.coproprietaire_balance_events
    WHERE source_id = p_appel_id AND source_type IN ('appel_publication', 'appel_suppression')
    GROUP BY coproprietaire_id
    HAVING ROUND(SUM(amount), 2) <> 0
  ) THEN
    RAISE EXCEPTION 'DRAFT_HAS_FINANCIAL_HISTORY';
  END IF;
  PERFORM public.appel_verifier_lignes(v_appel, p_lignes);

  DELETE FROM public.lignes_appels_de_fonds WHERE appel_de_fonds_id = p_appel_id;
  INSERT INTO public.lignes_appels_de_fonds (
    appel_de_fonds_id, coproprietaire_id, lot_id, montant_du,
    regularisation_ajustement, paye, date_paiement, part_fonds_travaux
  )
  SELECT p_appel_id, x.coproprietaire_id, x.lot_id, ROUND(x.montant, 2), 0, true, v_appel.date_echeance,
         public.appel_part_fonds_travaux(v_appel, ROUND(x.montant, 2), x.montant_fonds_travaux)
  FROM jsonb_to_recordset(p_lignes) AS x(coproprietaire_id uuid, lot_id uuid, montant numeric, montant_fonds_travaux numeric);

  UPDATE public.appels_de_fonds SET statut = 'confirme' WHERE id = p_appel_id;
END;
$$;


-- ── Répartition manquante d'un appel déjà émis ──────────────

CREATE OR REPLACE FUNCTION public.regenerer_appel(p_appel_id uuid, p_user_id uuid, p_lignes jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_appel public.appels_de_fonds%ROWTYPE;
  v record;
  v_part_ft numeric;
BEGIN
  v_appel := public.appel_verrouiller(p_appel_id, p_user_id);
  IF v_appel.statut NOT IN ('publie', 'confirme') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
  IF EXISTS (SELECT 1 FROM public.lignes_appels_de_fonds WHERE appel_de_fonds_id = p_appel_id) THEN
    RAISE EXCEPTION 'LINES_EXIST';
  END IF;
  PERFORM public.appel_verifier_lignes(v_appel, p_lignes);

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
    v_part_ft := CASE WHEN v.ecrit = 0
      THEN public.appel_part_fonds_travaux(v_appel, v.montant, v.montant_fonds_travaux) END;

    IF v.montant IS NOT NULL THEN
      -- Un appel importé est réputé réglé : aucune écriture de solde.
      INSERT INTO public.lignes_appels_de_fonds (
        appel_de_fonds_id, coproprietaire_id, lot_id, montant_du,
        regularisation_ajustement, paye, date_paiement, part_fonds_travaux
      ) VALUES (
        p_appel_id, v.coproprietaire_id, v.lot_id, v.montant, 0,
        v_appel.statut = 'confirme', CASE WHEN v_appel.statut = 'confirme' THEN v_appel.date_echeance END, v_part_ft
      );
    END IF;

    IF v_appel.statut = 'publie' THEN
      PERFORM public.appel_ecrire(
        v_appel, v.coproprietaire_id, COALESCE(v.montant, 0) - v.ecrit,
        CASE WHEN v.montant IS NULL THEN 'appel_suppression' ELSE 'appel_publication' END,
        v_appel.date_echeance,
        'Répartition régénérée — ' || v_appel.titre,
        jsonb_build_object('appelId', p_appel_id, 'regenerated', true), p_user_id,
        CASE WHEN public.appel_compte(v_appel) = 'mixte' THEN v_part_ft END
      );
    END IF;
  END LOOP;
END;
$$;


-- ── Paiement d'une ligne ────────────────────────────────────

CREATE OR REPLACE FUNCTION public.marquer_ligne_appel(
  p_appel_id uuid,
  p_ligne_id uuid,
  p_user_id uuid,
  p_paye boolean,
  p_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_appel public.appels_de_fonds%ROWTYPE;
  v_ligne public.lignes_appels_de_fonds%ROWTYPE;
  v_today date := (now() AT TIME ZONE 'Europe/Paris')::date;
BEGIN
  v_appel := public.appel_verrouiller(p_appel_id, p_user_id);
  IF v_appel.statut NOT IN ('publie', 'confirme') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;

  SELECT * INTO v_ligne FROM public.lignes_appels_de_fonds
  WHERE id = p_ligne_id AND appel_de_fonds_id = p_appel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LIGNE_NOT_FOUND'; END IF;

  -- Demande répétée : aucune nouvelle écriture.
  IF v_ligne.paye = p_paye THEN
    RETURN jsonb_build_object('changed', false, 'paye', v_ligne.paye, 'date_paiement', v_ligne.date_paiement);
  END IF;
  IF v_ligne.montant_du <= 0 THEN RAISE EXCEPTION 'LIGNE_SANS_MONTANT'; END IF;
  IF p_paye AND (p_date IS NULL OR p_date > v_today) THEN RAISE EXCEPTION 'INVALID_DATE'; END IF;

  UPDATE public.lignes_appels_de_fonds
  SET paye = p_paye, date_paiement = CASE WHEN p_paye THEN p_date END
  WHERE id = p_ligne_id;

  IF v_ligne.coproprietaire_id IS NOT NULL THEN
    PERFORM public.appel_ecrire(
      v_appel, v_ligne.coproprietaire_id,
      CASE WHEN p_paye THEN -v_ligne.montant_du ELSE v_ligne.montant_du END::numeric,
      CASE WHEN p_paye THEN 'payment_received' ELSE 'payment_cancelled' END,
      CASE WHEN p_paye THEN p_date ELSE v_today END,
      CASE WHEN p_paye THEN 'Paiement reçu — ' ELSE 'Annulation de paiement — ' END || v_appel.titre,
      jsonb_build_object('appelId', p_appel_id, 'ligneAppelId', p_ligne_id, 'montantDu', v_ligne.montant_du),
      p_user_id,
      CASE WHEN p_paye THEN -v_ligne.part_fonds_travaux ELSE v_ligne.part_fonds_travaux END
    );
  END IF;

  RETURN jsonb_build_object('changed', true, 'paye', p_paye, 'date_paiement', CASE WHEN p_paye THEN p_date END);
END;
$$;


-- ── Annulation / suppression ────────────────────────────────

CREATE OR REPLACE FUNCTION public.annuler_appel(p_appel_id uuid, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_appel public.appels_de_fonds%ROWTYPE;
  v_metadata jsonb := jsonb_build_object('appelId', p_appel_id, 'action', 'annulation');
  v_action text;
BEGIN
  v_appel := public.appel_verrouiller(p_appel_id, p_user_id);

  IF v_appel.statut = 'brouillon' THEN
    PERFORM public.appel_annuler_ecritures(v_appel, p_user_id, v_metadata, false);
    DELETE FROM public.lignes_appels_de_fonds WHERE appel_de_fonds_id = p_appel_id;
    DELETE FROM public.appels_de_fonds WHERE id = p_appel_id;
    v_action := 'deleted';
  ELSIF v_appel.statut IN ('publie', 'confirme') THEN
    PERFORM public.appel_annuler_ecritures(v_appel, p_user_id, v_metadata, true);
    UPDATE public.appels_de_fonds SET statut = 'annulee' WHERE id = p_appel_id;
    v_action := 'cancelled';
  ELSE
    RAISE EXCEPTION 'INVALID_STATUS';
  END IF;

  RETURN jsonb_build_object('action', v_action, 'previousStatus', v_appel.statut);
END;
$$;


-- ── Création (un appel ou une série, tout ou rien) ──────────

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
           description text, ag_resolution_id uuid, type_appel text, lignes jsonb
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
      description, ag_resolution_id, type_appel, statut, created_by
    ) VALUES (
      p_copropriete_id, BTRIM(v.titre), v.montant_total, COALESCE(v.montant_fonds_travaux, 0), v.date_echeance,
      v.description, v.ag_resolution_id, v.type_appel, 'brouillon', p_user_id
    ) RETURNING id INTO v_id;

    IF jsonb_typeof(v.lignes) = 'array' THEN
      PERFORM public.importer_appel(v_id, p_user_id, v.lignes);
    END IF;
    v_ids := v_ids || to_jsonb(v_id);
  END LOOP;

  RETURN v_ids;
END;
$$;


-- ── Support admin : mêmes règles d'annulation que le syndic ─

CREATE OR REPLACE FUNCTION public.admin_manage_appel(
  p_appel_id uuid,
  p_admin_id uuid,
  p_admin_email text,
  p_action text,
  p_titre text DEFAULT NULL,
  p_date_echeance date DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_montant_total numeric DEFAULT NULL,
  p_montant_fonds_travaux numeric DEFAULT NULL,
  p_edit_budget boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_appel public.appels_de_fonds%ROWTYPE;
  v_has_payments boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_id) THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED';
  END IF;
  SELECT * INTO v_appel FROM public.appels_de_fonds WHERE id = p_appel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'APPEL_NOT_FOUND'; END IF;
  IF p_action NOT IN ('edit', 'cancel', 'delete') THEN RAISE EXCEPTION 'INVALID_ACTION'; END IF;

  -- Les mises à jour concurrentes des lignes doivent se terminer avant les contrôles.
  PERFORM id FROM public.lignes_appels_de_fonds WHERE appel_de_fonds_id = p_appel_id FOR UPDATE;
  -- Une ligne à 0 € (soldée par un crédit) n'est pas un paiement.
  SELECT EXISTS (
    SELECT 1 FROM public.lignes_appels_de_fonds
    WHERE appel_de_fonds_id = p_appel_id AND paye = true AND montant_du > 0
  ) INTO v_has_payments;

  IF p_action = 'edit' THEN
    IF v_appel.statut NOT IN ('brouillon', 'publie', 'confirme') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
    IF NULLIF(BTRIM(p_titre), '') IS NULL OR p_date_echeance IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
    IF p_edit_budget AND v_appel.statut <> 'brouillon' THEN RAISE EXCEPTION 'BUDGET_DRAFT_ONLY'; END IF;
    IF p_edit_budget THEN
      IF p_montant_total IS NULL OR p_montant_total <= 0 OR p_montant_fonds_travaux IS NULL
        OR p_montant_fonds_travaux < 0 OR p_montant_fonds_travaux > p_montant_total
        OR p_description IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
      IF v_appel.type_appel = 'fonds_travaux' AND p_montant_fonds_travaux <> p_montant_total THEN
        RAISE EXCEPTION 'WORK_FUND_TOTAL';
      END IF;
      IF v_has_payments OR EXISTS (
        SELECT 1 FROM public.coproprietaire_balance_events
        WHERE source_id = p_appel_id AND source_type IN ('appel_publication', 'payment_received', 'payment_cancelled', 'appel_suppression')
      ) THEN RAISE EXCEPTION 'DRAFT_HAS_FINANCIAL_HISTORY'; END IF;
      DELETE FROM public.lignes_appels_de_fonds WHERE appel_de_fonds_id = p_appel_id;
    END IF;
    UPDATE public.appels_de_fonds
    SET titre = BTRIM(p_titre),
        date_echeance = p_date_echeance,
        description = CASE WHEN p_edit_budget THEN p_description ELSE description END,
        montant_total = CASE WHEN p_edit_budget THEN p_montant_total ELSE montant_total END,
        montant_fonds_travaux = CASE WHEN p_edit_budget THEN p_montant_fonds_travaux ELSE montant_fonds_travaux END
    WHERE id = p_appel_id;
  ELSE
    IF p_action = 'cancel' AND v_appel.statut NOT IN ('publie', 'confirme') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
    IF p_action = 'delete' AND v_appel.statut NOT IN ('brouillon', 'publie', 'confirme', 'annulee') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
    IF p_action = 'delete' AND (v_has_payments OR EXISTS (
      SELECT 1 FROM public.coproprietaire_balance_events
      WHERE source_id = p_appel_id AND source_type IN ('payment_received', 'payment_cancelled')
      GROUP BY coproprietaire_id
      HAVING ROUND(SUM(amount), 2) <> 0
    )) THEN RAISE EXCEPTION 'APPEL_HAS_PAYMENTS'; END IF;
    IF p_action = 'delete' AND v_appel.statut IN ('confirme', 'annulee') AND EXISTS (
      SELECT 1 FROM public.coproprietaire_balance_events
      WHERE source_id = p_appel_id AND source_type = 'payment_cancelled'
    ) THEN RAISE EXCEPTION 'APPEL_PAYMENT_HISTORY'; END IF;
    IF v_appel.statut = 'confirme' AND EXISTS (
      SELECT 1 FROM public.lignes_appels_de_fonds WHERE appel_de_fonds_id = p_appel_id AND NOT paye
    ) THEN RAISE EXCEPTION 'APPEL_PAYMENT_HISTORY'; END IF;
    IF v_appel.statut = 'publie' AND NOT EXISTS (
      SELECT 1 FROM public.lignes_appels_de_fonds WHERE appel_de_fonds_id = p_appel_id
    ) THEN RAISE EXCEPTION 'APPEL_MISSING_LINES'; END IF;
    IF v_appel.statut = 'publie' AND EXISTS (
      SELECT 1 FROM public.lignes_appels_de_fonds
      WHERE appel_de_fonds_id = p_appel_id AND NOT paye AND coproprietaire_id IS NULL
    ) THEN RAISE EXCEPTION 'APPEL_MISSING_OWNER'; END IF;
    IF v_appel.statut = 'brouillon' AND EXISTS (
      SELECT 1 FROM public.coproprietaire_balance_events
      WHERE source_id = p_appel_id AND source_type IN ('appel_publication', 'payment_received', 'payment_cancelled', 'appel_suppression')
    ) THEN RAISE EXCEPTION 'DRAFT_HAS_FINANCIAL_HISTORY'; END IF;

    IF v_appel.statut = 'publie' THEN
      PERFORM public.appel_annuler_ecritures(
        v_appel, p_admin_id,
        jsonb_build_object('appelId', p_appel_id, 'action', p_action, 'adminId', p_admin_id), true
      );
    END IF;
    IF p_action = 'cancel' THEN
      UPDATE public.appels_de_fonds SET statut = 'annulee' WHERE id = p_appel_id;
    ELSE
      DELETE FROM public.lignes_appels_de_fonds WHERE appel_de_fonds_id = p_appel_id;
      DELETE FROM public.appels_de_fonds WHERE id = p_appel_id;
    END IF;
  END IF;

  INSERT INTO public.user_events (user_id, user_email, event_type, label, severity, copropriete_id, metadata)
  VALUES (p_admin_id, LOWER(BTRIM(p_admin_email)), 'admin_appel_fonds_' || p_action,
    CASE p_action WHEN 'edit' THEN 'Appel de fonds modifié' WHEN 'cancel' THEN 'Appel de fonds annulé' ELSE 'Appel de fonds supprimé' END || ' — ' || v_appel.titre,
    'warning', v_appel.copropriete_id,
    jsonb_build_object('scope', 'admin', 'appelId', p_appel_id, 'previousStatus', v_appel.statut, 'budgetModified', p_edit_budget));
  RETURN v_appel.copropriete_id;
END;
$$;


-- ── Droits d'exécution : serveur uniquement ─────────────────

DO $$
DECLARE
  f regprocedure;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN (
      'appel_verrouiller', 'appel_compte', 'appel_ratio_fonds_travaux', 'appel_part_fonds_travaux', 'appel_ecrire',
      'appel_verifier_lignes', 'appel_annuler_ecritures', 'publier_appel', 'importer_appel',
      'regenerer_appel', 'marquer_ligne_appel', 'annuler_appel', 'creer_appels', 'admin_manage_appel'
    )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;


-- ── Lecture : un copropriétaire ne voit que ses lignes ──────

DROP POLICY IF EXISTS "appels_de_fonds_select" ON public.appels_de_fonds;
DROP POLICY IF EXISTS "coproprietaires_select_appels_de_fonds" ON public.appels_de_fonds;
CREATE POLICY "appels_de_fonds_select"
  ON public.appels_de_fonds FOR SELECT
  USING (
    copropriete_id IN (SELECT id FROM public.coproprietes WHERE syndic_id = (select auth.uid()))
    OR (statut <> 'brouillon' AND copropriete_id IN (SELECT get_user_copropriete_ids()))
  );

DROP POLICY IF EXISTS "lignes_appels_select" ON public.lignes_appels_de_fonds;
DROP POLICY IF EXISTS "coproprietaires_select_lignes_appels" ON public.lignes_appels_de_fonds;
CREATE POLICY "lignes_appels_select"
  ON public.lignes_appels_de_fonds FOR SELECT
  USING (
    appel_de_fonds_id IN (
      SELECT id FROM public.appels_de_fonds
      WHERE copropriete_id IN (SELECT id FROM public.coproprietes WHERE syndic_id = (select auth.uid()))
    )
    OR coproprietaire_id IN (
      SELECT id FROM public.coproprietaires WHERE user_id = (select auth.uid())
    )
  );
