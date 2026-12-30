-- Fiabilité du suivi des e-mails (/admin/emails)
--  1. « Traité » : un incident peut être clos à la main (acknowledged_at).
--  2. Déduplication des événements Resend (identifiant Svix).
--  3. Adresses bloquées après un rebond définitif (modifiable depuis l'admin).
--  4. Nettoyage : plus de relance sur les rebonds ni sur les types non relançables,
--     anciens incidents marqués traités, contenu des e-mails retiré de `payload`.

ALTER TABLE public.email_deliveries
  ADD COLUMN IF NOT EXISTS acknowledged_at timestamptz NULL;

COMMENT ON COLUMN public.email_deliveries.acknowledged_at IS
  'Incident (échec, rebond, plainte) marqué comme traité par un admin : exclu du compteur « À traiter ».';

CREATE INDEX IF NOT EXISTS email_deliveries_open_incidents_idx
  ON public.email_deliveries (created_at DESC)
  WHERE status IN ('failed', 'bounced', 'complained') AND acknowledged_at IS NULL;

ALTER TABLE public.email_delivery_events
  ADD COLUMN IF NOT EXISTS provider_event_id text NULL;

CREATE UNIQUE INDEX IF NOT EXISTS email_delivery_events_provider_event_id_key
  ON public.email_delivery_events (provider_event_id);

CREATE TABLE IF NOT EXISTS public.email_suppressions (
  email text PRIMARY KEY,
  reason text NULL,
  source text NOT NULL DEFAULT 'webhook' CHECK (source IN ('webhook', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz NULL
);

ALTER TABLE public.email_suppressions ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.email_suppressions IS
  'Adresses à ne plus relancer automatiquement (rebond définitif ou blocage admin). Accès service role uniquement.';

-- Les rebonds ne sont jamais relancés.
UPDATE public.email_deliveries
SET next_retry_at = NULL
WHERE status = 'bounced' AND next_retry_at IS NOT NULL;

-- Les échecs de types que les crons ne relancent pas n'ont aucune relance à attendre.
UPDATE public.email_deliveries
SET next_retry_at = NULL
WHERE status = 'failed'
  AND next_retry_at IS NOT NULL
  AND template_key NOT IN (
    'appel_avis', 'appel_rappel', 'appel_rappel_j1', 'appel_mise_en_demeure',
    'ag_convocation', 'ag_convocation_reminder_j14', 'ag_convocation_reminder_j7'
  );

-- Incidents de plus de 10 jours : déjà traités (renvoyés par les crons ou sans suite possible).
UPDATE public.email_deliveries
SET acknowledged_at = now()
WHERE status IN ('failed', 'bounced', 'complained')
  AND acknowledged_at IS NULL
  AND created_at < now() - INTERVAL '10 days';

-- Le contenu des e-mails (HTML, texte) n'a pas à être conservé dans le suivi.
UPDATE public.email_deliveries
SET payload = payload - 'html' - 'text' - 'attachments' - 'tags'
WHERE payload ?| ARRAY['html', 'text', 'attachments', 'tags'];
