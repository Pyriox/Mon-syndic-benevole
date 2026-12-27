-- ============================================================
-- Support admin : vue des tickets, pagination, notes internes, assignation
--
-- Remplace le chargement de TOUS les tickets et TOUS les messages à chaque
-- rendu admin (badge, accueil, page Support).
--
-- Notes et assignations sont dans des tables séparées, sans aucune policy RLS
-- (service role uniquement) : les clients lisent support_tickets et
-- support_messages via RLS et ne doivent jamais voir ces données.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.support_notes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id    uuid NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  author_id    uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  author_email text NOT NULL,
  content      text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 5000),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_notes_ticket_idx ON public.support_notes (ticket_id, created_at);

CREATE TABLE IF NOT EXISTS public.support_ticket_assignments (
  ticket_id   uuid PRIMARY KEY REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  admin_id    uuid NOT NULL REFERENCES public.admin_users(user_id) ON DELETE CASCADE,
  assigned_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_ticket_assignments_admin_idx ON public.support_ticket_assignments (admin_id);

ALTER TABLE public.support_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_ticket_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.support_notes, public.support_ticket_assignments FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.support_notes, public.support_ticket_assignments TO service_role;

-- ------------------------------------------------------------
-- Vue : un ticket avec son dernier message, son état de lecture et son assignation
-- ------------------------------------------------------------
CREATE OR REPLACE VIEW public.admin_support_ticket_overview
WITH (security_invoker = true)
AS
SELECT
  t.id,
  t.user_email,
  t.user_name,
  t.subject,
  t.status,
  t.created_at,
  t.updated_at,
  last.author     AS last_message_author,
  last.created_at AS last_message_at,
  unread.value    AS has_unread_admin_messages,
  CASE
    WHEN last.author IS NULL THEN 'no_messages'
    WHEN last.author = 'client' THEN 'waiting_support'
    WHEN unread.value THEN 'client_unread'
    ELSE 'client_read'
  END AS read_state,
  (t.status <> 'resolu' AND last.author IS DISTINCT FROM 'admin') AS pending,
  a.admin_id AS assigned_admin_id
FROM public.support_tickets t
LEFT JOIN LATERAL (
  SELECT m.author, m.created_at
  FROM public.support_messages m
  WHERE m.ticket_id = t.id
  ORDER BY m.created_at DESC
  LIMIT 1
) last ON true
CROSS JOIN LATERAL (
  SELECT EXISTS (
    SELECT 1 FROM public.support_messages m
    WHERE m.ticket_id = t.id AND m.author = 'admin' AND m.client_read = false
  ) AS value
) unread
LEFT JOIN public.support_ticket_assignments a ON a.ticket_id = t.id;

REVOKE ALL ON public.admin_support_ticket_overview FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.admin_support_ticket_overview TO service_role;

-- ------------------------------------------------------------
-- Liste filtrée / paginée + compteurs globaux
-- Retourne { total, rows, counts }
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_support_list(
  p_status   text    DEFAULT 'all',  -- all | ouvert | en_cours | resolu
  p_search   text    DEFAULT '',
  p_assignee text    DEFAULT 'all',  -- all | me | none
  p_me       uuid    DEFAULT NULL,
  p_ticket   uuid    DEFAULT NULL,   -- un ticket précis (lien direct / ticket sélectionné)
  p_limit    integer DEFAULT 12,
  p_offset   integer DEFAULT 0
) RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  WITH filtered AS (
    SELECT v.*
    FROM public.admin_support_ticket_overview v
    WHERE (p_ticket IS NULL OR v.id = p_ticket)
      AND (p_status = 'all' OR v.status = p_status)
      AND (btrim(coalesce(p_search, '')) = ''
            OR position(lower(btrim(p_search)) IN lower(v.user_name)) > 0
            OR position(lower(btrim(p_search)) IN lower(v.user_email)) > 0
            OR position(lower(btrim(p_search)) IN lower(v.subject)) > 0)
      AND (p_assignee = 'all'
            OR (p_assignee = 'me' AND v.assigned_admin_id = p_me)
            OR (p_assignee = 'none' AND v.assigned_admin_id IS NULL))
  ),
  page AS (
    SELECT f.*
    FROM filtered f
    ORDER BY f.updated_at DESC, f.id
    LIMIT least(greatest(coalesce(p_limit, 12), 1), 100)
    OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM filtered),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.updated_at DESC, p.id) FROM page p), '[]'::jsonb),
    'counts', (
      SELECT jsonb_build_object(
        'total', count(*),
        'ouvert', count(*) FILTER (WHERE status = 'ouvert'),
        'en_cours', count(*) FILTER (WHERE status = 'en_cours'),
        'resolu', count(*) FILTER (WHERE status = 'resolu')
      )
      FROM public.support_tickets
    )
  );
$$;

-- ------------------------------------------------------------
-- Badge « à traiter » : tickets non résolus dont le dernier mot n'est pas à l'admin
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_support_summary()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'pending', count(*),
    'open', count(*) FILTER (WHERE status = 'ouvert'),
    'in_progress', count(*) FILTER (WHERE status = 'en_cours')
  )
  FROM public.admin_support_ticket_overview
  WHERE pending;
$$;

-- ------------------------------------------------------------
-- Clôture automatique : réponse admin restée sans suite (cron quotidien)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_support_autoclose(p_days integer DEFAULT 7)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.support_tickets
  SET status = 'resolu'
  WHERE id IN (
    SELECT v.id
    FROM public.admin_support_ticket_overview v
    WHERE v.status <> 'resolu'
      AND v.last_message_author = 'admin'
      AND v.last_message_at <= now() - make_interval(days => greatest(p_days, 1))
  );
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- ------------------------------------------------------------
-- Admins assignables
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_support_admins()
RETURNS TABLE (id uuid, email text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
  SELECT u.id, u.email::text
  FROM public.admin_users a
  JOIN auth.users u ON u.id = a.user_id
  ORDER BY u.email;
$$;

REVOKE ALL ON FUNCTION public.admin_support_list(text, text, text, uuid, uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_support_list(text, text, text, uuid, uuid, integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_support_summary() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_support_summary() TO service_role;

REVOKE ALL ON FUNCTION public.admin_support_autoclose(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_support_autoclose(integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_support_admins() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_support_admins() TO service_role;
