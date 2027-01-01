-- ============================================================
-- Suppression atomique d'un copropriétaire
--
-- Libère ses lots et supprime la fiche dans la même transaction, uniquement si
-- le solde est nul (et sans rendre publics ses documents personnels).
-- Réservée aux routes serveur (service role).
--
-- Applicable à tout moment (de préférence avant le déploiement).
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.supprimer_coproprietaire(p_coproprietaire_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_solde numeric;
BEGIN
  SELECT COALESCE(solde, 0) INTO v_solde
  FROM public.coproprietaires
  WHERE id = p_coproprietaire_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'COPROPRIETAIRE_NOT_FOUND'; END IF;
  IF ABS(v_solde) >= 0.005 THEN RAISE EXCEPTION 'SOLDE_NON_NUL'; END IF;
  -- Tant que 20270112 n'est pas appliquée (ON DELETE SET NULL), leurs documents
  -- personnels deviendraient visibles par tous.
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE contype = 'f' AND confdeltype = 'n'
      AND conrelid = 'public.documents'::regclass AND confrelid = 'public.coproprietaires'::regclass
  ) AND EXISTS (SELECT 1 FROM public.documents WHERE coproprietaire_id = p_coproprietaire_id) THEN
    RAISE EXCEPTION 'DOCUMENTS_PERSONNELS';
  END IF;

  UPDATE public.lots SET coproprietaire_id = NULL WHERE coproprietaire_id = p_coproprietaire_id;
  DELETE FROM public.coproprietaires WHERE id = p_coproprietaire_id;
END;
$$;

REVOKE ALL ON FUNCTION public.supprimer_coproprietaire(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.supprimer_coproprietaire(uuid) TO service_role;

COMMIT;
