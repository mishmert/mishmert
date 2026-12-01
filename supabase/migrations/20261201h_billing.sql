-- Billing foundation (provider-agnostic).
-- • plans: size-based packages (public price list). Prices are editable here.
-- • businesses: trial_ends_at (14 days), subscription_status, plan, plan_expires_at.
--   New businesses start on a 14-day trial; SOC is 'comp' (never billed).
-- • business_billing_ok(): trial / active / comp, with a 3-day grace. has_perm()
--   requires it, so an expired business becomes read-only for managers.
-- • Billing columns can only change through the service role or the platform
--   functions (super admin) — never by a business's own managers.
-- • Employee limit per plan, checked when inviting.
-- • Platform view for the super admin returns business METADATA only.
-- • biz_select no longer lets a super admin read every business row.

CREATE TABLE IF NOT EXISTS public.plans (
  code          text PRIMARY KEY,
  name          text NOT NULL,
  max_employees int,              -- NULL = unlimited
  price_ils     int,              -- per month, before VAT; NULL = by quote
  sort_order    smallint NOT NULL DEFAULT 0,
  public        boolean NOT NULL DEFAULT true
);
ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS plans_read ON public.plans;
CREATE POLICY plans_read ON public.plans FOR SELECT TO anon, authenticated USING (true);
GRANT SELECT ON public.plans TO anon, authenticated;

INSERT INTO public.plans (code, name, max_employees, price_ils, sort_order, public) VALUES
  ('small',      'קטן',      10,   99,  1, true),
  ('medium',     'בינוני',   30,   199, 2, true),
  ('large',      'גדול',     75,   349, 3, true),
  ('enterprise', 'ארגוני',   NULL, NULL, 4, true),
  ('trial',      'ניסיון',   75,   0,   0, false),
  ('comp',       'ללא חיוב', NULL, 0,   9, false)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE public.businesses ADD COLUMN IF NOT EXISTS trial_ends_at timestamptz DEFAULT (now() + interval '14 days');
ALTER TABLE public.businesses ADD COLUMN IF NOT EXISTS subscription_status text NOT NULL DEFAULT 'trialing';
-- The old free/pro/enterprise check gives way to a reference to plans.
ALTER TABLE public.businesses DROP CONSTRAINT IF EXISTS businesses_plan_check;
ALTER TABLE public.businesses ALTER COLUMN plan SET DEFAULT 'trial';

UPDATE public.businesses
   SET plan = 'comp', subscription_status = 'active', trial_ends_at = NULL
 WHERE id = 'e9890707-0481-488c-846d-d75439b2ad94';
UPDATE public.businesses SET plan = 'trial' WHERE plan NOT IN (SELECT code FROM public.plans);
ALTER TABLE public.businesses
  ADD CONSTRAINT businesses_plan_fkey FOREIGN KEY (plan) REFERENCES public.plans(code);

-- Platform-level log (billing changes etc.). Not visible to any business;
-- the audit_log trigger would file these under the caller's own business.
CREATE TABLE IF NOT EXISTS public.platform_events (
  id          bigserial PRIMARY KEY,
  created_at  timestamptz NOT NULL DEFAULT now(),
  business_id uuid,
  actor_id    uuid,
  action      text NOT NULL,
  details     jsonb
);
ALTER TABLE public.platform_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_events FROM anon, authenticated;

-- Is the business allowed to work (write)?
CREATE OR REPLACE FUNCTION public.business_billing_ok(p_biz uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((
    SELECT b.plan = 'comp'
        OR (b.subscription_status = 'trialing' AND b.trial_ends_at IS NOT NULL
            AND b.trial_ends_at + interval '3 days' > now())
        OR (b.subscription_status IN ('active', 'past_due')
            AND (b.plan_expires_at IS NULL OR b.plan_expires_at + interval '3 days' > now()))
    FROM public.businesses b WHERE b.id = p_biz), false);
$$;
REVOKE ALL ON FUNCTION public.business_billing_ok(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.business_billing_ok(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.has_perm(p text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_admin_aal2() AND EXISTS (
    SELECT 1 FROM public.profiles me
    JOIN public.businesses b ON b.id = me.business_id
    WHERE me.id = auth.uid()
      AND public.business_billing_ok(b.id)
      AND (b.owner_id = me.id OR me.permissions IS NULL OR me.permissions ->> p = 'true'));
$$;

-- Billing columns: service role or platform functions only.
CREATE OR REPLACE FUNCTION public.protect_billing_columns()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL
     OR current_setting('app.platform_billing', true) = 'true' THEN
    RETURN NEW;
  END IF;
  IF NEW.plan IS DISTINCT FROM OLD.plan
     OR NEW.subscription_status IS DISTINCT FROM OLD.subscription_status
     OR NEW.trial_ends_at IS DISTINCT FROM OLD.trial_ends_at
     OR NEW.plan_expires_at IS DISTINCT FROM OLD.plan_expires_at
     OR NEW.stripe_customer_id IS DISTINCT FROM OLD.stripe_customer_id
     OR NEW.stripe_subscription_id IS DISTINCT FROM OLD.stripe_subscription_id
     OR NEW.plan_type IS DISTINCT FROM OLD.plan_type THEN
    RAISE EXCEPTION 'פרטי המנוי מתעדכנים רק דרך מערכת החיוב';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_billing_columns() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_protect_billing_columns ON public.businesses;
CREATE TRIGGER trg_protect_billing_columns BEFORE UPDATE ON public.businesses
  FOR EACH ROW EXECUTE FUNCTION public.protect_billing_columns();

-- Employee limit, checked when a new invitation is created.
CREATE OR REPLACE FUNCTION public.check_plan_employee_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  lim int; used int;
BEGIN
  SELECT p.max_employees INTO lim
    FROM public.businesses b JOIN public.plans p ON p.code = b.plan
   WHERE b.id = NEW.business_id;
  IF lim IS NULL THEN RETURN NEW; END IF;
  SELECT (SELECT count(*) FROM public.profiles WHERE business_id = NEW.business_id AND NOT is_deleted)
       + (SELECT count(*) FROM public.invitations
           WHERE business_id = NEW.business_id AND status = 'pending' AND expires_at > now())
    INTO used;
  IF used >= lim THEN
    RAISE EXCEPTION 'הגעתם למספר העובדים המקסימלי בחבילה (%). אפשר לשדרג בהגדרות ← חשבון ← מנוי', lim;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_plan_employee_limit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_check_plan_employee_limit ON public.invitations;
CREATE TRIGGER trg_check_plan_employee_limit BEFORE INSERT ON public.invitations
  FOR EACH ROW EXECUTE FUNCTION public.check_plan_employee_limit();

-- Platform (super admin): metadata only — no schedules, names of employees,
-- stations or settings.
CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_admin_aal2() AND EXISTS (
    SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_super_admin);
$$;
REVOKE ALL ON FUNCTION public.is_platform_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO authenticated;

CREATE OR REPLACE FUNCTION public.platform_businesses()
RETURNS TABLE(id uuid, name text, owner_email text, created_at timestamptz, onboarded boolean,
              plan text, subscription_status text, trial_ends_at timestamptz,
              plan_expires_at timestamptz, employees int, billing_ok boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'not allowed'; END IF;
  RETURN QUERY
    SELECT b.id, b.name, u.email::text, b.created_at, b.onboarded_at IS NOT NULL,
           b.plan, b.subscription_status, b.trial_ends_at, b.plan_expires_at,
           (SELECT count(*)::int FROM public.profiles p WHERE p.business_id = b.id AND NOT p.is_deleted),
           public.business_billing_ok(b.id)
      FROM public.businesses b
      LEFT JOIN auth.users u ON u.id = b.owner_id
     ORDER BY b.created_at DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.platform_businesses() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_businesses() TO authenticated;

CREATE OR REPLACE FUNCTION public.platform_set_plan(p_biz uuid, p_plan text, p_status text, p_until timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'not allowed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.plans WHERE code = p_plan) THEN RAISE EXCEPTION 'unknown plan'; END IF;
  IF p_status NOT IN ('trialing','active','past_due','canceled') THEN RAISE EXCEPTION 'bad status'; END IF;
  PERFORM set_config('app.platform_billing', 'true', true);
  UPDATE public.businesses
     SET plan = p_plan, subscription_status = p_status, plan_expires_at = p_until,
         trial_ends_at = CASE WHEN p_status = 'trialing' THEN COALESCE(p_until, trial_ends_at) ELSE trial_ends_at END
   WHERE id = p_biz;
  INSERT INTO public.platform_events (business_id, actor_id, action, details)
  VALUES (p_biz, auth.uid(), 'set_plan',
          jsonb_build_object('plan', p_plan, 'status', p_status, 'until', p_until));
END;
$$;
REVOKE ALL ON FUNCTION public.platform_set_plan(uuid, text, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_set_plan(uuid, text, text, timestamptz) TO authenticated;

DROP POLICY IF EXISTS biz_select ON public.businesses;
CREATE POLICY biz_select ON public.businesses FOR SELECT
  USING (id = (SELECT public.get_my_business_id()));
