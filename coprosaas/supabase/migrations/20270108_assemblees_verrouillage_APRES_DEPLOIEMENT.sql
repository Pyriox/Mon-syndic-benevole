-- ============================================================
-- Assemblées générales : verrouillage des écritures depuis le navigateur
--
-- À appliquer APRÈS le déploiement du code (l'ancien code écrit encore
-- directement les votes, présences et statuts). Suppose 20270107 appliquée.
--
-- Le navigateur ne peut plus que préparer l'assemblée, avant convocation et
-- avec un abonnement actif. Tout le reste passe par les routes serveur.
-- ============================================================

BEGIN;

REVOKE INSERT, UPDATE, DELETE ON public.ag_presences, public.votes_coproprietaires FROM anon, authenticated;
REVOKE INSERT, UPDATE ON public.assemblees_generales FROM anon, authenticated;
GRANT INSERT (copropriete_id, titre, date_ag, lieu, notes, statut, quorum_atteint, created_by)
  ON public.assemblees_generales TO authenticated;
GRANT UPDATE (titre, date_ag, lieu, notes, statut) ON public.assemblees_generales TO authenticated;

-- Vrai si l'assemblée est encore en préparation et l'abonnement actif.
CREATE OR REPLACE FUNCTION public.ag_est_modifiable(p_ag_id uuid)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.assemblees_generales a
    JOIN public.coproprietes c ON c.id = a.copropriete_id
    WHERE a.id = p_ag_id AND a.statut IN ('creation', 'planifiee')
      AND a.convocation_envoyee_le IS NULL AND a.convocation_recommandee_le IS NULL
      AND c.plan IN ('actif', 'essai')
  );
$$;

CREATE OR REPLACE FUNCTION public.ag_garde_assemblee()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  -- Les routes serveur (service role) et la maintenance ne sont pas limitées ici.
  IF COALESCE(auth.role(), '') <> 'authenticated' THEN RETURN COALESCE(NEW, OLD); END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.statut <> 'creation' THEN RAISE EXCEPTION 'AG_VERROUILLEE'; END IF;
    RETURN OLD;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.coproprietes WHERE id = NEW.copropriete_id AND plan IN ('actif', 'essai')) THEN
    RAISE EXCEPTION 'ABONNEMENT_REQUIS';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.statut <> 'creation' THEN RAISE EXCEPTION 'AG_VERROUILLEE'; END IF;
    RETURN NEW;
  END IF;

  IF NOT public.ag_est_modifiable(OLD.id)
    OR NOT (NEW.statut = OLD.statut OR (OLD.statut = 'creation' AND NEW.statut = 'planifiee')) THEN
    RAISE EXCEPTION 'AG_VERROUILLEE';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ag_garde_assemblee ON public.assemblees_generales;
CREATE TRIGGER ag_garde_assemblee
  BEFORE INSERT OR UPDATE OR DELETE ON public.assemblees_generales
  FOR EACH ROW EXECUTE FUNCTION public.ag_garde_assemblee();

CREATE OR REPLACE FUNCTION public.ag_garde_resolution()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'authenticated' THEN RETURN COALESCE(NEW, OLD); END IF;

  IF TG_OP = 'DELETE' THEN
    IF NOT public.ag_est_modifiable(OLD.ag_id) THEN RAISE EXCEPTION 'AG_VERROUILLEE'; END IF;
    RETURN OLD;
  END IF;

  IF NOT public.ag_est_modifiable(NEW.ag_id) OR (TG_OP = 'UPDATE' AND NEW.ag_id <> OLD.ag_id) THEN
    RAISE EXCEPTION 'AG_VERROUILLEE';
  END IF;
  -- Avant la séance, aucune résolution n'a de résultat.
  IF NEW.statut <> 'en_attente' OR COALESCE(NEW.voix_pour, 0) <> 0 OR COALESCE(NEW.voix_contre, 0) <> 0
    OR COALESCE(NEW.voix_abstention, 0) <> 0 OR NEW.resultat IS NOT NULL OR NEW.designation_resultats IS NOT NULL THEN
    RAISE EXCEPTION 'AG_VERROUILLEE';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ag_garde_resolution ON public.resolutions;
CREATE TRIGGER ag_garde_resolution
  BEFORE INSERT OR UPDATE OR DELETE ON public.resolutions
  FOR EACH ROW EXECUTE FUNCTION public.ag_garde_resolution();

COMMIT;
