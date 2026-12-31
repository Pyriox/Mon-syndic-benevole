-- ============================================================
-- Options payantes : lecture seule depuis le navigateur
--
-- Un syndic pouvait créer ou modifier lui-même une ligne de copro_addons et
-- activer une option payante sans paiement. Seuls Stripe et les routes serveur
-- (service role) écrivent dans cette table.
--
-- Applicable immédiatement, compatible avec le code en ligne.
-- ============================================================

BEGIN;

DROP POLICY IF EXISTS "Syndics can insert copro add-ons" ON public.copro_addons;
DROP POLICY IF EXISTS "Syndics can update copro add-ons" ON public.copro_addons;
DROP POLICY IF EXISTS "Syndics can delete copro add-ons" ON public.copro_addons;
REVOKE INSERT, UPDATE, DELETE ON public.copro_addons FROM anon, authenticated;

COMMIT;
