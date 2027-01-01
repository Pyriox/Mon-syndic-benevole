-- ============================================================
-- Dépenses et régularisation : fermeture de l'écriture directe
--
-- À appliquer APRÈS le déploiement du code (l'ancien code écrit encore
-- directement dans ces tables). Suppose 20270111_depenses_regularisation_appels.
--
-- 1. Les écritures passent par les actions serveur : abonnement, exercice
--    clôturé et répartitions ne peuvent plus être contournés.
-- 2. Un copropriétaire ne lit une régularisation qu'une fois l'exercice clôturé.
-- 3. Le mouvement de solde « libre » n'est plus appelable depuis le navigateur
--    (l'ajustement manuel motivé, set_coproprietaire_balance_manually, reste).
-- ============================================================

BEGIN;

REVOKE INSERT, UPDATE, DELETE ON
  public.depenses, public.repartitions_depenses, public.exercices, public.regularisation_lignes
FROM anon, authenticated;

DO $$
DECLARE
  p record;
BEGIN
  FOR p IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'regularisation_lignes'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.regularisation_lignes', p.policyname);
  END LOOP;
END $$;

ALTER TABLE public.regularisation_lignes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "regularisation_select"
  ON public.regularisation_lignes FOR SELECT TO authenticated
  USING (
    exercice_id IN (
      SELECT e.id FROM public.exercices e
      JOIN public.coproprietes c ON c.id = e.copropriete_id
      WHERE c.syndic_id = (select auth.uid())
    )
    OR (
      coproprietaire_id IN (SELECT id FROM public.coproprietaires WHERE user_id = (select auth.uid()))
      AND exercice_id IN (SELECT id FROM public.exercices WHERE statut = 'cloture')
    )
  );

REVOKE EXECUTE ON FUNCTION public.apply_coproprietaire_balance_delta(uuid, numeric, text, text, date, text, text, uuid, jsonb, uuid)
FROM authenticated;

COMMIT;
