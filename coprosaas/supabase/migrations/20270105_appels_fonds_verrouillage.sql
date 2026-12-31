-- ============================================================
-- Appels de fonds : fermeture de l'écriture directe et fiches copropriétaires
--
-- À appliquer APRÈS le déploiement du code (l'ancien code écrit encore
-- directement dans ces tables). Suppose 20270104 appliquée.
--
-- 1. Toutes les écritures passent par les API : abonnement et cohérence
--    des soldes ne peuvent plus être contournés depuis le navigateur.
-- 2. Un copropriétaire ne lit plus les fiches des autres (solde, e-mail,
--    téléphone). Les pages concernées passent par le serveur.
-- ============================================================

DROP POLICY IF EXISTS "syndic_all_appels_de_fonds" ON public.appels_de_fonds;
DROP POLICY IF EXISTS "appels_de_fonds_syndic_insert" ON public.appels_de_fonds;
DROP POLICY IF EXISTS "appels_de_fonds_syndic_update" ON public.appels_de_fonds;
DROP POLICY IF EXISTS "appels_de_fonds_syndic_delete" ON public.appels_de_fonds;
DROP POLICY IF EXISTS "syndic_all_lignes_appels" ON public.lignes_appels_de_fonds;
DROP POLICY IF EXISTS "lignes_appels_syndic_insert" ON public.lignes_appels_de_fonds;
DROP POLICY IF EXISTS "lignes_appels_syndic_update" ON public.lignes_appels_de_fonds;
DROP POLICY IF EXISTS "lignes_appels_syndic_delete" ON public.lignes_appels_de_fonds;
REVOKE INSERT, UPDATE, DELETE ON public.appels_de_fonds, public.lignes_appels_de_fonds FROM anon, authenticated;

DROP POLICY IF EXISTS "coproprietaires_select_coproprietaires" ON public.coproprietaires;
DROP POLICY IF EXISTS "coproprietaires_select" ON public.coproprietaires;
CREATE POLICY "coproprietaires_select"
  ON public.coproprietaires FOR SELECT
  USING (
    copropriete_id IN (SELECT id FROM public.coproprietes WHERE syndic_id = (select auth.uid()))
    OR user_id = (select auth.uid())
  );
