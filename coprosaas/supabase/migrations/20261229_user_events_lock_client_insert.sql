-- ============================================================
-- Sécurité : user_events sert de piste d'audit, seul le serveur doit y écrire.
--
-- La policy « auth_users_insert_own_events » permettait à tout utilisateur
-- connecté d'insérer directement des événements de n'importe quel type, avec des
-- métadonnées arbitraires (fausses actions d'administration comprises).
-- Toutes les écritures de l'application passent par le service role.
-- ============================================================

DROP POLICY IF EXISTS "auth_users_insert_own_events" ON public.user_events;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.user_events FROM anon, authenticated;
