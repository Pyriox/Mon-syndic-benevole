-- ============================================================
-- Agrégats admin côté SQL
--
-- Remplace les chargements complets (auth.admin.listUsers + selectAll sur
-- lots / coproprietaires / AG / dépenses / incidents) faits par les pages
-- /admin, /admin/utilisateurs et /admin/coproprietes : filtres, tri,
-- pagination et compteurs sont désormais calculés en base.
--
-- Toutes les fonctions sont SECURITY DEFINER (lecture de auth.users) et donc
-- réservées au service role : le contrôle admin reste fait côté serveur Next.js.
-- ============================================================

-- Dernière activité par utilisateur (sessions heartbeat)
CREATE INDEX IF NOT EXISTS user_sessions_user_activity_idx
  ON public.user_sessions (user_id, last_activity_at DESC);

-- ------------------------------------------------------------
-- Utilisateurs : liste filtrée / triée / paginée
-- Retourne { total, rows: [...] }
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_users_overview(
  p_search   text    DEFAULT '',
  p_role     text    DEFAULT 'all',   -- all | admin | syndic | membre
  p_verified text    DEFAULT 'all',   -- all | yes | no
  p_sort     text    DEFAULT 'last_active', -- last_active | created | tickets
  p_order    text    DEFAULT 'desc',  -- asc | desc
  p_limit    integer DEFAULT 25,
  p_offset   integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_search text    := lower(btrim(coalesce(p_search, '')));
  v_limit  integer := least(greatest(coalesce(p_limit, 25), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_asc    boolean := (p_order = 'asc');
  v_result jsonb;
BEGIN
  WITH tickets AS (
    SELECT lower(user_email) AS email, count(*)::integer AS n
    FROM public.support_tickets
    WHERE user_email IS NOT NULL AND status IS DISTINCT FROM 'resolu'
    GROUP BY 1
  ),
  sessions AS (
    SELECT user_id, max(last_activity_at) AS last_session_at
    FROM public.user_sessions
    WHERE last_activity_at >= now() - interval '90 days'
    GROUP BY user_id
  ),
  base AS (
    SELECT
      u.id,
      u.email::text AS email,
      u.created_at,
      u.email_confirmed_at,
      u.last_sign_in_at,
      coalesce(u.raw_user_meta_data ->> 'full_name', '') AS full_name,
      (u.raw_user_meta_data ->> 'role') AS meta_role,
      (a.user_id IS NOT NULL) AS is_admin,
      greatest(p.last_active_at, s.last_session_at) AS last_active_at,
      (p.suspended_at IS NOT NULL) AS suspended,
      coalesce(t.n, 0) AS tickets
    FROM auth.users u
    LEFT JOIN public.admin_users a ON a.user_id = u.id
    LEFT JOIN public.profiles p ON p.id = u.id
    LEFT JOIN sessions s ON s.user_id = u.id
    LEFT JOIN tickets t ON t.email = lower(u.email)
  ),
  filtered AS (
    SELECT b.*
    FROM base b
    WHERE (v_search = ''
            OR position(v_search IN lower(coalesce(b.email, ''))) > 0
            OR position(v_search IN lower(b.full_name)) > 0)
      AND (p_role = 'all' OR p_role = CASE
            WHEN b.is_admin THEN 'admin'
            WHEN b.meta_role = 'copropriétaire' THEN 'membre'
            ELSE 'syndic' END)
      AND (p_verified = 'all'
            OR (p_verified = 'yes' AND b.email_confirmed_at IS NOT NULL)
            OR (p_verified = 'no' AND b.email_confirmed_at IS NULL))
  ),
  ranked AS (
    SELECT f.*,
      row_number() OVER (
        ORDER BY
          (CASE WHEN v_asc THEN k.sk END) ASC NULLS LAST,
          (CASE WHEN NOT v_asc THEN k.sk END) DESC NULLS LAST,
          f.created_at DESC,
          f.id
      ) AS rn
    FROM filtered f
    CROSS JOIN LATERAL (
      SELECT CASE
        WHEN p_sort = 'tickets' THEN f.tickets::numeric
        WHEN p_sort = 'created' THEN extract(epoch FROM f.created_at)
        ELSE extract(epoch FROM coalesce(f.last_active_at, f.last_sign_in_at, 'epoch'::timestamptz))
      END AS sk
    ) k
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM filtered),
    'rows', coalesce((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'email', r.email,
          'full_name', r.full_name,
          'meta_role', r.meta_role,
          'is_admin', r.is_admin,
          'email_confirmed_at', r.email_confirmed_at,
          'created_at', r.created_at,
          'last_sign_in_at', r.last_sign_in_at,
          'last_active_at', r.last_active_at,
          'suspended', r.suspended,
          'tickets', r.tickets
        ) ORDER BY r.rn)
      FROM ranked r
      WHERE r.rn > v_offset AND r.rn <= v_offset + v_limit
    ), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

-- ------------------------------------------------------------
-- Utilisateurs : KPI globaux
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_users_kpis()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
  WITH sessions AS (
    SELECT user_id, max(last_activity_at) AS last_session_at
    FROM public.user_sessions
    WHERE last_activity_at >= now() - interval '90 days'
    GROUP BY user_id
  ),
  base AS (
    SELECT
      u.id,
      u.created_at,
      u.email_confirmed_at,
      (u.raw_user_meta_data ->> 'role') AS meta_role,
      (a.user_id IS NOT NULL) AS is_admin,
      coalesce(greatest(p.last_active_at, s.last_session_at), u.last_sign_in_at, u.created_at) AS activity_ref
    FROM auth.users u
    LEFT JOIN public.admin_users a ON a.user_id = u.id
    LEFT JOIN public.profiles p ON p.id = u.id
    LEFT JOIN sessions s ON s.user_id = u.id
  )
  SELECT jsonb_build_object(
    'total', count(*),
    'syndics', count(*) FILTER (WHERE meta_role IS DISTINCT FROM 'copropriétaire'),
    'members', count(*) FILTER (WHERE meta_role = 'copropriétaire'),
    'syndics_verified', count(*) FILTER (WHERE meta_role IS DISTINCT FROM 'copropriétaire' AND email_confirmed_at IS NOT NULL),
    'members_verified', count(*) FILTER (WHERE meta_role = 'copropriétaire' AND email_confirmed_at IS NOT NULL),
    'unconfirmed', count(*) FILTER (WHERE email_confirmed_at IS NULL),
    'unconfirmed_old', count(*) FILTER (WHERE email_confirmed_at IS NULL AND NOT is_admin AND created_at < now() - interval '7 days'),
    'new_7d', count(*) FILTER (WHERE created_at >= now() - interval '7 days'),
    'new_30d', count(*) FILTER (WHERE created_at >= now() - interval '30 days'),
    'inactive_30d', count(*) FILTER (WHERE NOT is_admin AND activity_ref < now() - interval '30 days'),
    'ticket_users', (
      SELECT count(DISTINCT lower(user_email))
      FROM public.support_tickets
      WHERE user_email IS NOT NULL AND user_email <> '' AND status IS DISTINCT FROM 'resolu'
    )
  )
  FROM base;
$$;

-- ------------------------------------------------------------
-- Copropriétés : liste filtrée / triée / paginée avec indicateurs
-- Retourne { total, rows, stats, summary }
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_copros_overview(
  p_plan       text    DEFAULT '',     -- '' | essai | actif | inactif | resilie | passe_du
  p_search     text    DEFAULT '',
  p_orphaned   boolean DEFAULT false,
  p_no_lots    boolean DEFAULT false,
  p_no_members boolean DEFAULT false,
  p_risk       boolean DEFAULT false,
  p_sort       text    DEFAULT 'created', -- status | health | incidents | depenses | lots | members | name | renewal | created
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
  scored AS (
    SELECT e.*,
      greatest(0, least(100,
        100
        - CASE e.plan WHEN 'passe_du' THEN 35 WHEN 'inactif' THEN 20 WHEN 'resilie' THEN 15 ELSE 0 END
        - least(e.open_incidents * 10, 40)
        - CASE WHEN e.lots_count = 0 THEN 15 ELSE 0 END
        - CASE WHEN e.members_count = 0 THEN 10 ELSE 0 END
      )) AS health
    FROM enriched e
  ),
  plan_filtered AS (
    SELECT s.*
    FROM scored s
    WHERE (p_plan = ''
            OR (p_plan = 'essai' AND (s.plan IS NULL OR s.plan = 'essai'))
            OR (p_plan <> 'essai' AND s.plan = p_plan))
      AND (v_search = ''
            OR position(v_search IN lower(coalesce(s.nom, ''))) > 0
            OR position(v_search IN lower(coalesce(s.ville, ''))) > 0
            OR position(v_search IN lower(coalesce(s.code_postal, ''))) > 0)
  ),
  filtered AS (
    SELECT f.*
    FROM plan_filtered f
    WHERE (NOT p_orphaned OR f.syndic_id IS NULL)
      AND (NOT p_no_lots OR f.lots_count = 0)
      AND (NOT p_no_members OR f.members_count = 0)
      AND (NOT p_risk OR f.health <= 59)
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
          (CASE WHEN f.plan = 'actif' THEN 0 WHEN f.plan IS NULL OR f.plan = 'essai' THEN 1 ELSE 2 END) * 1000
          + (CASE WHEN f.plan IS NOT NULL AND f.plan NOT IN ('actif', 'essai') THEN 100 - f.health ELSE 0 END)
        WHEN 'health' THEN f.health::numeric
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
          'open_incidents', r.open_incidents,
          'health', r.health
        ) ORDER BY r.rn)
      FROM ranked r
      WHERE r.rn > v_offset AND r.rn <= v_offset + v_limit
    ), '[]'::jsonb),
    'summary', (
      SELECT jsonb_build_object(
        'orphaned', count(*) FILTER (WHERE syndic_id IS NULL),
        'no_lots', count(*) FILTER (WHERE lots_count = 0),
        'no_members', count(*) FILTER (WHERE members_count = 0),
        'critical', count(*) FILTER (WHERE health <= 59)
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
      FROM scored
    )
  ) INTO v_result;

  RETURN v_result;
END;
$$;

-- ------------------------------------------------------------
-- Accueil admin : indicateurs copropriétés (hors comptes admin) + top 5
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_copro_stats()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
  WITH real AS (
    SELECT c.*
    FROM public.coproprietes c
    WHERE c.syndic_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.admin_users a WHERE a.user_id = c.syndic_id)
  ),
  lots AS (SELECT copropriete_id, count(*)::integer AS n FROM public.lots GROUP BY 1),
  members AS (SELECT copropriete_id, count(*)::integer AS n FROM public.coproprietaires GROUP BY 1),
  ags AS (SELECT copropriete_id, count(*)::integer AS n FROM public.assemblees_generales GROUP BY 1),
  top AS (
    SELECT c.id, c.nom,
      coalesce(m.n, 0) AS members_count,
      coalesce(l.n, 0) AS lots_count,
      coalesce(a.n, 0) AS ag_count
    FROM public.coproprietes c
    LEFT JOIN members m ON m.copropriete_id = c.id
    LEFT JOIN lots l ON l.copropriete_id = c.id
    LEFT JOIN ags a ON a.copropriete_id = c.id
    ORDER BY coalesce(m.n, 0) DESC, coalesce(l.n, 0) DESC, coalesce(a.n, 0) DESC, c.created_at DESC, c.id
    LIMIT 5
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM public.coproprietes),
    'real_total', (SELECT count(*) FROM real),
    'actif', (SELECT count(*) FROM real WHERE plan = 'actif'),
    'essai', (SELECT count(*) FROM real WHERE plan IS NULL OR plan = 'essai'),
    'passe_du', (SELECT count(*) FROM real WHERE plan = 'passe_du'),
    'passe_du_recent', (
      SELECT count(*) FROM real
      WHERE plan = 'passe_du' AND (plan_period_end IS NULL OR plan_period_end >= now() - interval '45 days')
    ),
    'had_stripe', (SELECT count(*) FROM real WHERE coalesce(stripe_customer_id, '') <> ''),
    'churned', (SELECT count(*) FROM real WHERE coalesce(stripe_customer_id, '') <> '' AND plan = 'resilie'),
    'plan_breakdown', coalesce((
      SELECT jsonb_object_agg(plan_id, n)
      FROM (SELECT plan_id, count(*) AS n FROM real WHERE plan = 'actif' AND plan_id IS NOT NULL GROUP BY plan_id) x
    ), '{}'::jsonb),
    'upcoming_renewals', (
      SELECT count(*) FROM real
      WHERE plan = 'actif' AND plan_period_end >= now() AND plan_period_end <= now() + interval '14 days'
    ),
    'upcoming_renewal_names', coalesce((
      SELECT jsonb_agg(nom ORDER BY plan_period_end)
      FROM (
        SELECT nom, plan_period_end FROM real
        WHERE plan = 'actif' AND plan_period_end >= now() AND plan_period_end <= now() + interval '14 days'
        ORDER BY plan_period_end
        LIMIT 10
      ) r
    ), '[]'::jsonb),
    'top', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', id, 'nom', nom, 'members', members_count, 'lots', lots_count, 'ags', ag_count
      ))
      FROM top
    ), '[]'::jsonb)
  );
$$;

-- ------------------------------------------------------------
-- Droits : service role uniquement
-- ------------------------------------------------------------
REVOKE ALL ON FUNCTION public.admin_users_overview(text, text, text, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_users_overview(text, text, text, text, text, integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_users_kpis() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_users_kpis() TO service_role;

REVOKE ALL ON FUNCTION public.admin_copros_overview(text, text, boolean, boolean, boolean, boolean, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_copros_overview(text, text, boolean, boolean, boolean, boolean, text, text, integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_copro_stats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_copro_stats() TO service_role;
