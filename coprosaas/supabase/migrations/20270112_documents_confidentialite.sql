-- ============================================================
-- Documents individuels : ils le restent après la suppression du copropriétaire
--
-- La clé étrangère « ON DELETE SET NULL » vidait coproprietaire_id : l'avis
-- personnel devenait un document partagé, visible par tous. L'identifiant est
-- désormais conservé (il ne correspond plus à personne : seul le syndic lit le
-- document). La cohérence est contrôlée à l'écriture par un déclencheur.
--
-- Referme aussi la lecture des noms de dossiers des autres copropriétés du
-- même syndic.
--
-- Compatible avec le code en ligne : à appliquer immédiatement (avant le
-- déploiement de préférence). Suppose 20260415 appliquée.
--
-- Les documents déjà rendus partagés ne sont pas récupérables automatiquement.
-- Pour les repérer :
--   SELECT id, copropriete_id, nom, created_at FROM public.documents
--   WHERE coproprietaire_id IS NULL AND nom ILIKE 'Avis %';
-- ============================================================

BEGIN;

DO $$
DECLARE
  fk record;
BEGIN
  FOR fk IN
    SELECT c.conname FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.conrelid = 'public.documents'::regclass
      AND a.attname = 'coproprietaire_id'
  LOOP
    EXECUTE format('ALTER TABLE public.documents DROP CONSTRAINT %I', fk.conname);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.documents_controle_coproprietaire()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.coproprietaire_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.coproprietaires
    WHERE id = NEW.coproprietaire_id AND copropriete_id = NEW.copropriete_id
  ) THEN
    RAISE EXCEPTION 'COPROPRIETAIRE_INVALIDE';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.documents_controle_coproprietaire() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS documents_controle_coproprietaire ON public.documents;
CREATE TRIGGER documents_controle_coproprietaire
  BEFORE INSERT OR UPDATE OF coproprietaire_id, copropriete_id ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.documents_controle_coproprietaire();

-- Vrai si le dossier, ou l'un de ses sous-dossiers, contient un document que
-- le copropriétaire connecté peut lire.
CREATE OR REPLACE FUNCTION public.dossier_visible_membre(p_dossier_id uuid)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public
AS $$
  WITH RECURSIVE arbre(id) AS (
    SELECT p_dossier_id
    UNION
    SELECT d.id FROM public.document_dossiers d JOIN arbre a ON d.parent_id = a.id
  )
  SELECT EXISTS (
    SELECT 1 FROM arbre a
    JOIN public.documents doc ON doc.dossier_id = a.id
    JOIN public.coproprietaires c ON c.copropriete_id = doc.copropriete_id AND c.user_id = auth.uid()
    WHERE doc.coproprietaire_id IS NULL
      OR doc.coproprietaire_id IN (SELECT id FROM public.coproprietaires WHERE user_id = auth.uid())
  );
$$;

REVOKE ALL ON FUNCTION public.dossier_visible_membre(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dossier_visible_membre(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS "coproprietaires_select_document_dossiers" ON public.document_dossiers;
DROP POLICY IF EXISTS "document_dossiers_select" ON public.document_dossiers;
CREATE POLICY "document_dossiers_select"
  ON public.document_dossiers FOR SELECT
  USING (
    syndic_id = (select auth.uid())
    OR public.dossier_visible_membre(id)
  );

COMMIT;
