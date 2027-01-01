-- ============================================================
-- Incidents : création et modification réservées aux routes serveur
--
-- Les routes vérifient le syndic et l'abonnement, ce que les règles RLS ne
-- font pas. La suppression reste soumise aux règles RLS (inchangées).
--
-- À appliquer APRÈS le déploiement du code (l'ancien code écrit encore
-- directement les statuts et le journal depuis le navigateur).
-- ============================================================

REVOKE INSERT, UPDATE ON public.incidents FROM anon, authenticated;
