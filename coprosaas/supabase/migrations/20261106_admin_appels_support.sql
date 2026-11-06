-- Les opérations de support sur les appels et leurs soldes sont atomiques.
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
  v_ligne record;
  v_account_type text;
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
  SELECT EXISTS (
    SELECT 1 FROM public.lignes_appels_de_fonds
    WHERE appel_de_fonds_id = p_appel_id AND paye = true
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

    -- Même règle que l'annulation syndic : retrait des dettes impayées d'un appel publié.
    IF v_appel.statut = 'publie' THEN
      v_account_type := CASE WHEN v_appel.type_appel = 'fonds_travaux' THEN 'fonds_travaux'
        WHEN COALESCE(v_appel.montant_fonds_travaux, 0) > 0 THEN 'mixte' ELSE 'principal' END;
      FOR v_ligne IN
        SELECT coproprietaire_id, SUM(montant_du - COALESCE(regularisation_ajustement, 0)) AS montant
        FROM public.lignes_appels_de_fonds
        WHERE appel_de_fonds_id = p_appel_id AND NOT paye AND coproprietaire_id IS NOT NULL
        GROUP BY coproprietaire_id ORDER BY coproprietaire_id
      LOOP
        PERFORM public.apply_coproprietaire_balance_delta(
          v_ligne.coproprietaire_id, -v_ligne.montant,
          'Annulation d''appel de fonds — ' || v_appel.titre, 'appel_suppression',
          CURRENT_DATE, NULL, v_account_type, p_appel_id,
          jsonb_build_object('appelId', p_appel_id, 'action', p_action, 'adminId', p_admin_id), p_admin_id
        );
      END LOOP;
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

REVOKE ALL ON FUNCTION public.admin_manage_appel(uuid, uuid, text, text, text, date, text, numeric, numeric, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_manage_appel(uuid, uuid, text, text, text, date, text, numeric, numeric, boolean) TO service_role;
