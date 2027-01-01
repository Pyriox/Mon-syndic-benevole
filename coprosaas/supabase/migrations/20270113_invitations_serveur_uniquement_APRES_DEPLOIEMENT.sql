-- ============================================================
-- Invitations : écrites et lues par le serveur uniquement
--
-- Le syndic ne doit jamais connaître le jeton (il pourrait créer un compte à
-- l'adresse d'autrui) : ni en lisant la table, ni en choisissant la valeur à
-- l'insertion.
--
-- À appliquer APRÈS le déploiement du code (l'ancien code insère et lit le jeton
-- avec la session du syndic).
-- ============================================================

BEGIN;

DROP POLICY IF EXISTS "invitations_syndic_insert" ON public.invitations;
REVOKE INSERT, UPDATE, DELETE, SELECT ON public.invitations FROM anon, authenticated;

-- Lecture de toutes les colonnes sauf le jeton (la politique « syndic » s'applique toujours).
DO $$
DECLARE
  cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ') INTO cols
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'invitations' AND column_name <> 'token';
  EXECUTE format('GRANT SELECT (%s) ON public.invitations TO authenticated', cols);
END $$;

-- Les anciens envois journalisaient le jeton dans un suivi lisible par le syndic.
UPDATE public.email_deliveries
SET legal_reference = NULL
WHERE template_key = 'invitation' AND legal_reference IS NOT NULL;

COMMIT;
