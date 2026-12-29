-- ============================================================
-- /admin/coproprietes : recherche par syndic, sans score de santé
--
-- Remplace admin_copros_overview (20261227_admin_aggregates) :
--   - la recherche porte aussi sur le nom et l'e-mail du syndic ;
--   - le score de santé, son tri et le filtre associé sont supprimés.
-- ============================================================

DROP FUNCTION IF EXISTS public.admin_copros_overview(text, text, boolean, boolean, boolean, boolean, text, text, integer, integer);

CREATE OR REPLACE FUNCTION public.admin_copros_overview(
  p_plan       text    DEFAULT '',     -- '' | essai | actif | inactif | resilie | passe_du
  p_search     text    DEFAULT '',
  p_orphaned   boolean DEFAULT false,
  p_no_lots    boolean DEFAULT false,
  p_no_members boolean DEFAULT false,
  p_sort       text    DEFAULT 'created', -- status | incidents | depenses | lots | members | name | renewal | created
  p_order      text    DEFAULT 'desc',
  p_limit      integer DEFAULT 20,
  p_offset     integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_search text    := lower(btrim(coalesce(p_search, '')));
  v_limit  integer := least(greatest(coalesce(p_limit, 20), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_asc    boolean := (p_order = 'asc') OR p_sort = 'status';
  v_result jsonb;
BEGIN
  WITH lots AS (
    SELECT copropriete_id, count(*)::integer AS n FROM public.lots GROUP BY 1
  ),
  members AS (
    SELECT copropriete_id, count(*)::integer AS n FROM public.coproprietaires GROUP BY 1
  ),
  ags AS (
    SELECT copropriete_id, count(*)::integer AS n FROM public.assemblees_generales GROUP BY 1
  ),
  deps AS (
    SELECT copropriete_id, coalesce(sum(montant), 0)::numeric AS total FROM public.depenses GROUP BY 1
  ),
  incs AS (
    SELECT copropriete_id, count(*)::integer AS n
    FROM public.incidents
    WHERE statut IS DISTINCT FROM 'resolu'
    GROUP BY 1
  ),
  enriched AS (
    SELECT
      c.id, c.nom, c.adresse, c.code_postal, c.ville, c.nombre_lots,
      c.plan, c.plan_id, c.syndic_id, c.stripe_customer_id, c.stripe_subscription_id,
      c.plan_period_end, c.plan_cancel_at_period_end, c.created_at,
      pr.full_name AS syndic_name, pr.email AS syndic_email,
      coalesce(l.n, 0) AS lots_count,
      coalesce(m.n, 0) AS members_count,
      coalesce(a.n, 0) AS ag_count,
      coalesce(d.total, 0) AS depenses_total,
      coalesce(i.n, 0) AS open_incidents
    FROM public.coproprietes c
    LEFT JOIN public.profiles pr ON pr.id = c.syndic_id
    LEFT JOIN lots l ON l.copropriete_id = c.id
    LEFT JOIN members m ON m.copropriete_id = c.id
    LEFT JOIN ags a ON a.copropriete_id = c.id
    LEFT JOIN deps d ON d.copropriete_id = c.id
    LEFT JOIN incs i ON i.copropriete_id = c.id
  ),
  plan_filtered AS (
    SELECT e.*
    FROM enriched e
    WHERE (p_plan = ''
            OR (p_plan = 'essai' AND (e.plan IS NULL OR e.plan = 'essai'))
            OR (p_plan <> 'essai' AND e.plan = p_plan))
      AND (v_search = ''
            OR position(v_search IN lower(coalesce(e.nom, ''))) > 0
            OR position(v_search IN lower(coalesce(e.ville, ''))) > 0
            OR position(v_search IN lower(coalesce(e.code_postal, ''))) > 0
            OR position(v_search IN lower(coalesce(e.syndic_name, ''))) > 0
            OR position(v_search IN lower(coalesce(e.syndic_email, ''))) > 0)
  ),
  filtered AS (
    SELECT f.*
    FROM plan_filtered f
    WHERE (NOT p_orphaned OR f.syndic_id IS NULL)
      AND (NOT p_no_lots OR f.lots_count = 0)
      AND (NOT p_no_members OR f.members_count = 0)
  ),
  ranked AS (
    SELECT f.*,
      row_number() OVER (
        ORDER BY
          (CASE WHEN v_asc THEN k.sk END) ASC NULLS LAST,
          (CASE WHEN NOT v_asc THEN k.sk END) DESC NULLS LAST,
          (CASE WHEN v_asc AND p_sort = 'name' THEN lower(f.nom) END) ASC,
          (CASE WHEN NOT v_asc AND p_sort = 'name' THEN lower(f.nom) END) DESC,
          f.created_at DESC,
          f.id
      ) AS rn
    FROM filtered f
    CROSS JOIN LATERAL (
      SELECT CASE p_sort
        WHEN 'status' THEN
          CASE
            WHEN f.plan = 'actif' THEN 0
            WHEN f.plan IS NULL OR f.plan = 'essai' THEN 1
            WHEN f.plan = 'passe_du' THEN 2
            WHEN f.plan = 'inactif' THEN 3
            ELSE 4
          END::numeric
        WHEN 'incidents' THEN f.open_incidents::numeric
        WHEN 'depenses' THEN f.depenses_total
        WHEN 'lots' THEN f.lots_count::numeric
        WHEN 'members' THEN f.members_count::numeric
        WHEN 'name' THEN 0::numeric
        WHEN 'renewal' THEN
          CASE WHEN (f.plan = 'actif' OR f.plan = 'essai' OR f.plan IS NULL) AND f.plan_period_end IS NOT NULL
            THEN extract(epoch FROM f.plan_period_end) END
        ELSE extract(epoch FROM f.created_at)
      END AS sk
    ) k
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM filtered),
    'rows', coalesce((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'nom', r.nom,
          'adresse', r.adresse,
          'code_postal', r.code_postal,
          'ville', r.ville,
          'nombre_lots', r.nombre_lots,
          'plan', r.plan,
          'plan_id', r.plan_id,
          'syndic_id', r.syndic_id,
          'stripe_customer_id', r.stripe_customer_id,
          'stripe_subscription_id', r.stripe_subscription_id,
          'plan_period_end', r.plan_period_end,
          'plan_cancel_at_period_end', r.plan_cancel_at_period_end,
          'created_at', r.created_at,
          'syndic_name', r.syndic_name,
          'syndic_email', r.syndic_email,
          'lots_count', r.lots_count,
          'members_count', r.members_count,
          'ag_count', r.ag_count,
          'depenses_total', r.depenses_total,
          'open_incidents', r.open_incidents
        ) ORDER BY r.rn)
      FROM ranked r
      WHERE r.rn > v_offset AND r.rn <= v_offset + v_limit
    ), '[]'::jsonb),
    'summary', (
      SELECT jsonb_build_object(
        'orphaned', count(*) FILTER (WHERE syndic_id IS NULL),
        'no_lots', count(*) FILTER (WHERE lots_count = 0),
        'no_members', count(*) FILTER (WHERE members_count = 0)
      )
      FROM filtered
    ),
    'stats', (
      SELECT jsonb_build_object(
        'total', count(*),
        'actif', count(*) FILTER (WHERE plan = 'actif'),
        'essai', count(*) FILTER (WHERE plan IS NULL OR plan = 'essai'),
        'inactif', count(*) FILTER (WHERE plan = 'inactif'),
        'resilie', count(*) FILTER (WHERE plan = 'resilie'),
        'passe_du', count(*) FILTER (WHERE plan = 'passe_du'),
        'lots', coalesce(sum(lots_count), 0),
        'members', coalesce(sum(members_count), 0)
      )
      FROM enriched
    )
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_copros_overview(text, text, boolean, boolean, boolean, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_copros_overview(text, text, boolean, boolean, boolean, text, text, integer, integer) TO service_role;
