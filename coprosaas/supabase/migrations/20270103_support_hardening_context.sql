-- ============================================================
-- Support : fermeture de l'écriture directe, contexte des tickets, filtre « en attente »
--
-- 1. Toutes les écritures passent par les API (service role). Les policies
--    INSERT permettaient à un utilisateur connecté de créer un ticket au nom
--    d'une autre adresse, ou d'écrire dans un ticket sans contrôle.
-- 2. Rôle, motif et copropriété enregistrés sur le ticket.
-- 3. Filtre « en attente de réponse » et tri par date du dernier message.
-- ============================================================

DROP POLICY IF EXISTS "support_tickets_insert_own" ON public.support_tickets;
DROP POLICY IF EXISTS "support_messages_insert_client" ON public.support_messages;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.support_tickets, public.support_messages FROM anon, authenticated;

ALTER TABLE public.support_tickets
  ADD COLUMN IF NOT EXISTS requester_role text NULL CHECK (requester_role IN ('syndic', 'coproprietaire')),
  ADD COLUMN IF NOT EXISTS topic text NULL,
  ADD COLUMN IF NOT EXISTS copropriete_id uuid NULL REFERENCES public.coproprietes(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS support_tickets_copropriete_idx ON public.support_tickets (copropriete_id);

-- Les nouvelles colonnes sont ajoutées à la fin : CREATE OR REPLACE VIEW l'impose.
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
  a.admin_id AS assigned_admin_id,
  t.user_id,
  t.requester_role,
  t.topic,
  t.copropriete_id,
  c.nom AS copropriete_nom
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
LEFT JOIN public.support_ticket_assignments a ON a.ticket_id = t.id
LEFT JOIN public.coproprietes c ON c.id = t.copropriete_id;

CREATE OR REPLACE FUNCTION public.admin_support_list(
  p_status   text    DEFAULT 'all',  -- all | pending | ouvert | en_cours | resolu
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
    SELECT v.*, coalesce(v.last_message_at, v.created_at) AS activity_at
    FROM public.admin_support_ticket_overview v
    WHERE (p_ticket IS NULL OR v.id = p_ticket)
      AND (p_status = 'all' OR v.status = p_status OR (p_status = 'pending' AND v.pending))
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
    ORDER BY f.activity_at DESC, f.id
    LIMIT least(greatest(coalesce(p_limit, 12), 1), 100)
    OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM filtered),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.activity_at DESC, p.id) FROM page p), '[]'::jsonb),
    'counts', (
      SELECT jsonb_build_object(
        'total', count(*),
        'pending', count(*) FILTER (WHERE pending),
        'ouvert', count(*) FILTER (WHERE status = 'ouvert'),
        'en_cours', count(*) FILTER (WHERE status = 'en_cours'),
        'resolu', count(*) FILTER (WHERE status = 'resolu')
      )
      FROM public.admin_support_ticket_overview
    )
  );
$$;
