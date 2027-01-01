-- ============================================================
-- Résolutions : majorité « unanimité »
--
-- La table a été créée hors migrations : si une contrainte ou un type énuméré
-- limite la colonne majorite, la nouvelle valeur doit y être ajoutée.
--
-- À appliquer AVANT le déploiement du code (compatible avec l'ancien).
-- ============================================================

DO $$
DECLARE
  c record;
  v_type regtype;
  v_restreinte boolean := false;
BEGIN
  SELECT atttypid::regtype INTO v_type FROM pg_attribute
  WHERE attrelid = 'public.resolutions'::regclass AND attname = 'majorite';

  IF EXISTS (SELECT 1 FROM pg_type WHERE oid = v_type AND typtype = 'e') THEN
    EXECUTE format('ALTER TYPE %s ADD VALUE IF NOT EXISTS %L', v_type, 'unanimite');
    RETURN;
  END IF;

  FOR c IN
    SELECT con.conname FROM pg_constraint con
    JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)
    WHERE con.conrelid = 'public.resolutions'::regclass AND con.contype = 'c' AND a.attname = 'majorite'
  LOOP
    EXECUTE format('ALTER TABLE public.resolutions DROP CONSTRAINT %I', c.conname);
    v_restreinte := true;
  END LOOP;

  IF v_restreinte THEN
    ALTER TABLE public.resolutions ADD CONSTRAINT resolutions_majorite_check
      CHECK (majorite IN ('article_24', 'article_25', 'article_26', 'unanimite')) NOT VALID;
  END IF;
END $$;
