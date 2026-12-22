-- ============================================================
-- Sécurité : fonctions SECURITY DEFINER encore exécutables par anon.
-- REVOKE ... FROM PUBLIC ne retire pas les droits explicites de anon/authenticated
-- accordés par Supabase : on les retire nommément.
--
-- - cloturer_regularisation_exercice : aucun contrôle d'identité, modifie des soldes.
--   Appelée uniquement via le service role (regularisation/actions.ts).
-- - find_auth_user_id_by_email : énumération de comptes. Appelée uniquement via le service role.
-- - upsert_user_session : accepte un user_id arbitraire. Appelée uniquement via le service role.
-- - handle_new_user : fonction de trigger, jamais appelée directement.
-- get_user_copropriete_ids reste exécutable : utilisée par les politiques RLS, elle ne
-- renvoie que les copropriétés de l'appelant (auth.uid()).
-- ============================================================

REVOKE ALL ON FUNCTION public.cloturer_regularisation_exercice(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cloturer_regularisation_exercice(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.find_auth_user_id_by_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_auth_user_id_by_email(text) TO service_role;

REVOKE ALL ON FUNCTION public.upsert_user_session(uuid, interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_user_session(uuid, interval) TO service_role;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
