-- ============================================================
-- Documents : bucket privé
--
-- Public, il servait tout fichier à quiconque en connaissait l'adresse, sans
-- connexion ni contrôle de copropriété. L'application passe déjà par des liens
-- signés générés côté serveur, anciennes URL publiques comprises.
--
-- Applicable immédiatement, compatible avec le code en ligne.
-- ============================================================

UPDATE storage.buckets SET public = false WHERE id = 'documents';
