-- ============================================================
-- Migration : purges planifiées des données personnelles (RGPD)
--
-- Durées de conservation (alignées sur la politique de confidentialité) :
--   user_events   : journaux d'activité et d'authentification 12 mois,
--                   actions d'administration 24 mois,
--                   facturation 10 ans (obligation comptable)
--   email_deliveries : e-mails à valeur probante 5 ans, autres 12 mois
--   support_tickets  : 24 mois après la dernière mise à jour
--   user_sessions    : 12 mois
--   app_notifications: 12 mois
-- Les événements du cycle de vie du compte (user_registered,
-- account_confirmed, jalons) sont conservés tant que le compte existe.
-- ============================================================

CREATE OR REPLACE FUNCTION public.purge_old_activity_events()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  deleted_count integer := 0;
  step_count integer;
BEGIN
  -- Journaux opérationnels et d'authentification : 12 mois
  DELETE FROM public.user_events
  WHERE created_at < now() - INTERVAL '12 months'
    AND event_type IN (
      'copropriete_created', 'copropriete_updated',
      'appel_fonds_created', 'appel_fonds_status_changed', 'appel_fonds_deleted',
      'ag_created', 'ag_status_changed',
      'coproprietaire_added', 'coproprietaire_updated', 'coproprietaire_deleted',
      'lot_added', 'lot_updated', 'lot_deleted',
      'document_added', 'document_updated', 'document_deleted',
      'ticket_created',
      'login_success', 'login_failed',
      'password_reset_requested', 'password_reset_completed',
      'email_confirmation_resent',
      'account_erased'
    );
  GET DIAGNOSTICS step_count = ROW_COUNT;
  deleted_count := deleted_count + step_count;

  -- Audit des actions d'administration : 24 mois
  DELETE FROM public.user_events
  WHERE created_at < now() - INTERVAL '24 months'
    AND event_type LIKE 'admin\_%';
  GET DIAGNOSTICS step_count = ROW_COUNT;
  deleted_count := deleted_count + step_count;

  -- Facturation : 10 ans
  DELETE FROM public.user_events
  WHERE created_at < now() - INTERVAL '10 years'
    AND event_type IN (
      'trial_started', 'trial_cancelled',
      'subscription_created', 'subscription_cancelled',
      'payment_succeeded', 'payment_failed'
    );
  GET DIAGNOSTICS step_count = ROW_COUNT;
  deleted_count := deleted_count + step_count;

  RETURN deleted_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.purge_expired_operational_data()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  emails_deleted integer;
  tickets_deleted integer;
  sessions_deleted integer;
  notifications_deleted integer;
BEGIN
  -- E-mails à valeur probante : 5 ans ; autres e-mails : 12 mois
  DELETE FROM public.email_deliveries
  WHERE (
    legal_event_type IN (
      'convocation_ag', 'pv_ag', 'ag_convocation_reminder',
      'appel_de_fonds_avis', 'appel_de_fonds_rappel', 'appel_de_fonds_rappel_impaye'
    )
    AND created_at < now() - INTERVAL '5 years'
  ) OR (
    (legal_event_type IS NULL OR legal_event_type NOT IN (
      'convocation_ag', 'pv_ag', 'ag_convocation_reminder',
      'appel_de_fonds_avis', 'appel_de_fonds_rappel', 'appel_de_fonds_rappel_impaye'
    ))
    AND created_at < now() - INTERVAL '12 months'
  );
  GET DIAGNOSTICS emails_deleted = ROW_COUNT;

  -- Tickets de support (messages supprimés en cascade) : 24 mois
  DELETE FROM public.support_tickets
  WHERE updated_at < now() - INTERVAL '24 months';
  GET DIAGNOSTICS tickets_deleted = ROW_COUNT;

  -- Sessions d'utilisation : 12 mois
  DELETE FROM public.user_sessions
  WHERE last_activity_at < now() - INTERVAL '12 months';
  GET DIAGNOSTICS sessions_deleted = ROW_COUNT;

  -- Notifications in-app : 12 mois
  DELETE FROM public.app_notifications
  WHERE created_at < now() - INTERVAL '12 months';
  GET DIAGNOSTICS notifications_deleted = ROW_COUNT;

  RETURN jsonb_build_object(
    'email_deliveries', emails_deleted,
    'support_tickets', tickets_deleted,
    'user_sessions', sessions_deleted,
    'app_notifications', notifications_deleted
  );
END;
$$;

REVOKE ALL ON FUNCTION public.purge_old_activity_events() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.purge_expired_operational_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_old_activity_events() TO service_role;
GRANT EXECUTE ON FUNCTION public.purge_expired_operational_data() TO service_role;
