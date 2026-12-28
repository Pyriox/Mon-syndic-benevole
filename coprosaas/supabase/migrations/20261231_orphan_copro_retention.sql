-- ============================================================
-- Conservation des copropriétés sans syndic
--
-- Le cron resilie-data-retention avertit les copropriétaires, puis supprime la
-- copropriété 90 jours après si aucun syndic n'a été désigné. Ces colonnes
-- portent l'avancement du cycle ; tout changement de syndic l'annule.
-- ============================================================

ALTER TABLE public.coproprietes
  ADD COLUMN IF NOT EXISTS orphan_notified_at timestamptz,
  ADD COLUMN IF NOT EXISTS orphan_reminded_at timestamptz;

CREATE OR REPLACE FUNCTION public.reset_orphan_notice()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.syndic_id IS DISTINCT FROM OLD.syndic_id THEN
    NEW.orphan_notified_at := NULL;
    NEW.orphan_reminded_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_orphan_notice() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS coproprietes_reset_orphan_notice ON public.coproprietes;
CREATE TRIGGER coproprietes_reset_orphan_notice
  BEFORE UPDATE OF syndic_id ON public.coproprietes
  FOR EACH ROW EXECUTE FUNCTION public.reset_orphan_notice();
