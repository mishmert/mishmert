-- Job roles inside a shift + stations as branches.
--
-- Job roles (תפקידים): an organisation with several populations (e.g. מאבטחים
-- and בודקים) staffs one shift with a minimum per role ("בוקר: 3 מאבטחים + בודק").
-- • job_roles             — the business's roles (removed = active=false, no DELETE).
-- • profiles.job_role_ids — roles an employee can fill (several allowed).
-- • shift_types.role_counts — {role_id: minimum} per shift; the shift's total
--   is max(headcount, sum of minimums). Which role a person fills is derived
--   (a matching of people to role slots), so assignments are unchanged.
-- • The feature is optional: businesses.enabled_features.job_roles = true.
--
-- Branches (סניפים): stations already give per-group shifts, employees and a
-- manager scope; businesses.stations_kind only changes the wording
-- ('station' = עמדות, 'branch' = סניפים).

CREATE TABLE IF NOT EXISTS public.job_roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 40),
  color       text NOT NULL DEFAULT '#3B82F6',
  sort_order  smallint NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_roles_business_idx ON public.job_roles (business_id);
ALTER TABLE public.job_roles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.job_roles FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.job_roles TO authenticated;

-- Everyone in the business sees the role names (employees see their own roles).
DROP POLICY IF EXISTS job_roles_select ON public.job_roles;
CREATE POLICY job_roles_select ON public.job_roles FOR SELECT TO authenticated
  USING (business_id = (SELECT public.get_my_business_id()));
DROP POLICY IF EXISTS job_roles_insert ON public.job_roles;
CREATE POLICY job_roles_insert ON public.job_roles FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_perm('settings')) AND business_id = (SELECT public.get_my_business_id()));
DROP POLICY IF EXISTS job_roles_update ON public.job_roles;
CREATE POLICY job_roles_update ON public.job_roles FOR UPDATE TO authenticated
  USING ((SELECT public.has_perm('settings')) AND business_id = (SELECT public.get_my_business_id()))
  WITH CHECK ((SELECT public.has_perm('settings')) AND business_id = (SELECT public.get_my_business_id()));

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS job_role_ids uuid[];
ALTER TABLE public.shift_types ADD COLUMN IF NOT EXISTS role_counts jsonb;
ALTER TABLE public.businesses ADD COLUMN IF NOT EXISTS stations_kind text NOT NULL DEFAULT 'station';
ALTER TABLE public.businesses DROP CONSTRAINT IF EXISTS businesses_stations_kind_check;
ALTER TABLE public.businesses ADD CONSTRAINT businesses_stations_kind_check
  CHECK (stations_kind IN ('station', 'branch'));

-- Guard: an employee's roles, like their stations, need the "employees" permission.
CREATE OR REPLACE FUNCTION public.restrict_role_permission_changes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  biz_owner uuid;
  owner_only boolean;
BEGIN
  IF auth.uid() IS NULL
     OR current_setting('app.bypass_self_escalation_check', true) = 'true' THEN
    RETURN NEW;
  END IF;

  owner_only :=
       NEW.role IS DISTINCT FROM OLD.role
    OR NEW.permissions IS DISTINCT FROM OLD.permissions
    OR NEW.manage_station_ids IS DISTINCT FROM OLD.manage_station_ids
    OR (OLD.role IN ('admin','manager') AND OLD.id IS DISTINCT FROM auth.uid()
        AND (NEW.is_deleted IS DISTINCT FROM OLD.is_deleted
             OR NEW.business_id IS DISTINCT FROM OLD.business_id));

  IF owner_only THEN
    SELECT owner_id INTO biz_owner FROM public.businesses WHERE id = OLD.business_id;
    IF biz_owner IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'רק המנהל הראשי יכול לשנות תפקידים והרשאות או להסיר מנהלים';
    END IF;
  END IF;

  IF NEW.station_ids IS DISTINCT FROM OLD.station_ids AND NOT public.has_perm('employees') THEN
    RAISE EXCEPTION 'אין הרשאה לשנות עמדות של עובד';
  END IF;
  IF NEW.job_role_ids IS DISTINCT FROM OLD.job_role_ids AND NOT public.has_perm('employees') THEN
    RAISE EXCEPTION 'אין הרשאה לשנות תפקידים של עובד';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.restrict_role_permission_changes() FROM PUBLIC, anon, authenticated;

-- New businesses: job roles off.
ALTER TABLE public.businesses ALTER COLUMN enabled_features
  SET DEFAULT '{"chat": true, "swaps": true, "job_roles": false, "qualifications": false, "calendar_export": true, "push_notifications": true}'::jsonb;
