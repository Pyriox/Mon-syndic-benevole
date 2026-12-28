-- ============================================================
-- Suppression de compte bloquée par les colonnes « auteur »
--
-- Une dépense, un appel de fonds, un ajustement de solde… gardent une référence
-- vers le compte qui les a créés. Sans ON DELETE, cette référence empêche de
-- supprimer le compte. La donnée appartient à la copropriété : elle est
-- conservée et la référence est mise à NULL.
--
-- Couvre toutes les clés étrangères simples du schéma public vers auth.users ou
-- public.profiles en « NO ACTION » ou « RESTRICT ».
-- ============================================================

DO $$
DECLARE
  fk record;
BEGIN
  FOR fk IN
    SELECT c.conname, c.conrelid::regclass AS table_name, a.attname AS column_name,
           c.confrelid::regclass AS target, ta.attname AS target_column,
           EXISTS (
             SELECT 1 FROM pg_index i
             WHERE i.indrelid = c.conrelid AND i.indisprimary AND a.attnum = ANY (i.indkey)
           ) AS is_primary_key
    FROM pg_constraint c
    JOIN pg_class r ON r.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = r.relnamespace AND n.nspname = 'public'
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    JOIN pg_attribute ta ON ta.attrelid = c.confrelid AND ta.attnum = c.confkey[1]
    WHERE c.contype = 'f'
      AND array_length(c.conkey, 1) = 1
      AND c.confdeltype IN ('a', 'r')
      AND c.confrelid IN ('auth.users'::regclass, 'public.profiles'::regclass)
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', fk.table_name, fk.conname);

    -- Une clé primaire (profiles.id) ne peut pas devenir NULL : la ligne suit le compte.
    IF fk.is_primary_key THEN
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %s (%I) ON DELETE CASCADE',
        fk.table_name, fk.conname, fk.column_name, fk.target, fk.target_column);
    ELSE
      EXECUTE format('ALTER TABLE %s ALTER COLUMN %I DROP NOT NULL', fk.table_name, fk.column_name);
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %s (%I) ON DELETE SET NULL',
        fk.table_name, fk.conname, fk.column_name, fk.target, fk.target_column);
    END IF;

    RAISE NOTICE 'Clé étrangère corrigée : %.%', fk.table_name, fk.column_name;
  END LOOP;
END $$;
