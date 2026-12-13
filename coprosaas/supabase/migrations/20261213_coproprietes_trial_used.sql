-- ============================================================
-- Migration : essai gratuit par copropriété
--
-- L'essai de 14 jours est accordé une seule fois PAR COPROPRIÉTÉ
-- (et non plus une seule fois par utilisateur). Le flag est posé à true
-- au premier checkout.session.completed de la copropriété, ce qui empêche
-- un nouvel essai après une résiliation (stripe_subscription_id est alors remis à NULL).
-- ============================================================

ALTER TABLE public.coproprietes
  ADD COLUMN IF NOT EXISTS trial_used boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.coproprietes.trial_used IS
  'True si cette copropriété a déjà souscrit un abonnement Stripe (essai de 14 jours consommé).';

-- Copropriétés ayant déjà eu un abonnement
UPDATE public.coproprietes
   SET trial_used = true
 WHERE trial_used = false
   AND (stripe_subscription_id IS NOT NULL OR plan IN ('essai', 'actif', 'passe_du', 'resilie'));
