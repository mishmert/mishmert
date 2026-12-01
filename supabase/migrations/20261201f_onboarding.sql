-- Onboarding wizard.
-- • businesses.onboarded_at — NULL until the owner finishes the setup wizard.
-- • New businesses start on config_version 2 (shift_types) with neutral rules;
--   SOC keeps the exact rules the engine always used for it.
ALTER TABLE public.businesses ADD COLUMN IF NOT EXISTS onboarded_at timestamptz;
ALTER TABLE public.businesses ALTER COLUMN config_version SET DEFAULT 2;
ALTER TABLE public.businesses ALTER COLUMN rules SET DEFAULT '{}'::jsonb;

UPDATE public.businesses
   SET onboarded_at = COALESCE(onboarded_at, created_at, now()),
       rules = '{"min_rest_hours": 7, "one_shift_per_day": true, "max_shifts_per_week": 5}'::jsonb
 WHERE id = 'e9890707-0481-488c-846d-d75439b2ad94';
