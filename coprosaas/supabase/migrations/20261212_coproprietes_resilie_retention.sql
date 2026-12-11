-- ============================================================
-- Migration : conservation des données après résiliation (90 jours)
--
-- resilie_at                  : date de passage du plan à 'resilie'
-- resilie_deletion_warned_at  : date d'envoi de l'e-mail d'avertissement
--
-- Cycle : résiliation (J) → avertissement (J+60) → suppression (J+90,
-- au plus tôt 30 jours après l'avertissement). Une réactivation du plan
-- remet les deux dates à NULL. Le cron /api/cron/resilie-data-retention
-- applique ce cycle.
-- ============================================================

ALTER TABLE public.coproprietes
  ADD COLUMN IF NOT EXISTS resilie_at timestamptz,
  ADD COLUMN IF NOT EXISTS resilie_deletion_warned_at timestamptz;

CREATE OR REPLACE FUNCTION public.track_copropriete_resiliation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.plan = 'resilie' THEN
    IF OLD.plan IS DISTINCT FROM 'resilie' THEN
      NEW.resilie_at := now();
      NEW.resilie_deletion_warned_at := NULL;
    END IF;
  ELSE
    NEW.resilie_at := NULL;
    NEW.resilie_deletion_warned_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_track_copropriete_resiliation ON public.coproprietes;
CREATE TRIGGER trg_track_copropriete_resiliation
  BEFORE UPDATE OF plan ON public.coproprietes
  FOR EACH ROW EXECUTE FUNCTION public.track_copropriete_resiliation();

-- Les copropriétés déjà résiliées démarrent leur délai de 90 jours à la date de la migration.
UPDATE public.coproprietes
   SET resilie_at = now()
 WHERE plan = 'resilie' AND resilie_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_coproprietes_resilie_at
  ON public.coproprietes (resilie_at)
  WHERE plan = 'resilie';
