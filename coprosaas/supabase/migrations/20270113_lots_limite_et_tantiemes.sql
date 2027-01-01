-- ============================================================
-- Limite de lots et tantièmes : contrôles en base
--
-- La limite de l'offre n'était vérifiée que par l'interface ; le navigateur peut
-- écrire directement dans lots. Mêmes seuils que getLotLimit (src/lib/subscription.ts).
-- Le service role (routes serveur, admin) n'est pas concerné.
--
-- Applicable à tout moment, compatible avec le code en ligne.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.lots_garde_limite()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_plan text;
  v_plan_id text;
  v_limit integer := 10;
BEGIN
  IF COALESCE(auth.role(), '') <> 'authenticated' THEN RETURN NEW; END IF;

  -- Le verrou empêche deux ajouts simultanés de dépasser la limite.
  SELECT plan, plan_id INTO v_plan, v_plan_id
  FROM public.coproprietes WHERE id = NEW.copropriete_id FOR UPDATE;

  IF v_plan IN ('actif', 'essai') THEN
    IF v_plan_id = 'illimite' THEN RETURN NEW; END IF;
    IF v_plan_id = 'confort' THEN v_limit := 20; END IF;
  END IF;

  IF (SELECT count(*) FROM public.lots WHERE copropriete_id = NEW.copropriete_id) >= v_limit THEN
    RAISE EXCEPTION 'LIMITE_LOTS';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS lots_garde_limite ON public.lots;
CREATE TRIGGER lots_garde_limite
  BEFORE INSERT ON public.lots
  FOR EACH ROW EXECUTE FUNCTION public.lots_garde_limite();

-- NOT VALID : les lignes existantes ne bloquent pas la migration.
ALTER TABLE public.lots DROP CONSTRAINT IF EXISTS lots_tantiemes_positifs;
ALTER TABLE public.lots ADD CONSTRAINT lots_tantiemes_positifs CHECK (tantiemes >= 0) NOT VALID;

COMMIT;
