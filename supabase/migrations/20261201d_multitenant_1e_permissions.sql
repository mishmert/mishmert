-- Multi-tenant 1e — manager permissions + tenant-scoping fixes.
--
-- • One owner per business (businesses.owner_id, already protected by
--   prevent_owner_hijack). The owner can do everything.
-- • Other managers get profiles.permissions (jsonb). NULL = everything, so
--   existing managers keep exactly what they had until the owner restricts them.
--   Keys: schedule, requests, employees, settings.
-- • Only the owner changes roles / permissions, invites managers, and assigns
--   station managers.
-- • Fixes: several write policies used is_admin() with no business check, and
--   biz_select let any manager read every business row.

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS permissions jsonb;

-- ── Helpers ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.is_business_owner()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_admin_aal2() AND EXISTS (
    SELECT 1 FROM public.profiles me
    JOIN public.businesses b ON b.id = me.business_id
    WHERE me.id = auth.uid() AND b.owner_id = me.id);
$$;

CREATE OR REPLACE FUNCTION public.has_perm(p text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_admin_aal2() AND EXISTS (
    SELECT 1 FROM public.profiles me
    JOIN public.businesses b ON b.id = me.business_id
    WHERE me.id = auth.uid()
      AND (b.owner_id = me.id OR me.permissions IS NULL OR me.permissions ->> p = 'true'));
$$;

REVOKE ALL ON FUNCTION public.is_business_owner() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_perm(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_business_owner() TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_perm(text) TO authenticated;

-- ── Only the owner changes roles / permissions of others ────────────────
CREATE OR REPLACE FUNCTION public.restrict_role_permission_changes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  biz_owner uuid;
BEGIN
  -- Role / permission changes, and removing or moving another manager.
  IF NEW.role IS NOT DISTINCT FROM OLD.role
     AND NEW.permissions IS NOT DISTINCT FROM OLD.permissions
     AND NOT (OLD.role IN ('admin','manager') AND OLD.id IS DISTINCT FROM auth.uid()
              AND (NEW.is_deleted IS DISTINCT FROM OLD.is_deleted
                   OR NEW.business_id IS DISTINCT FROM OLD.business_id)) THEN
    RETURN NEW;
  END IF;
  -- Server-side flows (service role, invitation consume / business creation).
  IF auth.uid() IS NULL
     OR current_setting('app.bypass_self_escalation_check', true) = 'true' THEN
    RETURN NEW;
  END IF;
  SELECT owner_id INTO biz_owner FROM public.businesses WHERE id = OLD.business_id;
  IF biz_owner IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'רק המנהל הראשי יכול לשנות תפקידים והרשאות או להסיר מנהלים';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.restrict_role_permission_changes() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_restrict_role_permission_changes ON public.profiles;
CREATE TRIGGER trg_restrict_role_permission_changes
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.restrict_role_permission_changes();

-- New owner must be a manager of the same business.
CREATE OR REPLACE FUNCTION public.check_new_owner()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id AND NEW.owner_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.profiles p
                   WHERE p.id = NEW.owner_id AND p.business_id = NEW.id
                     AND p.role IN ('admin','manager') AND NOT p.is_deleted) THEN
      RAISE EXCEPTION 'המנהל הראשי החדש חייב להיות מנהל פעיל בעסק';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_new_owner() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_check_new_owner ON public.businesses;
CREATE TRIGGER trg_check_new_owner
  BEFORE UPDATE OF owner_id ON public.businesses
  FOR EACH ROW EXECUTE FUNCTION public.check_new_owner();

-- ── Policies ───────────────────────────────────────────────────────────
-- businesses
DROP POLICY IF EXISTS biz_select ON public.businesses;
CREATE POLICY biz_select ON public.businesses FOR SELECT
  USING (id = (SELECT public.get_my_business_id())
         OR EXISTS (SELECT 1 FROM public.profiles WHERE id = (SELECT auth.uid()) AND is_super_admin));
DROP POLICY IF EXISTS biz_update ON public.businesses;
CREATE POLICY biz_update ON public.businesses FOR UPDATE TO authenticated
  USING (id = (SELECT public.get_my_business_id()) AND (SELECT public.has_perm('settings')));

-- schedules / assignments
DROP POLICY IF EXISTS sched_insert ON public.schedules;
CREATE POLICY sched_insert ON public.schedules FOR INSERT TO authenticated
  WITH CHECK (business_id = (SELECT public.get_my_business_id()) AND (SELECT public.has_perm('schedule')));
DROP POLICY IF EXISTS sched_update ON public.schedules;
CREATE POLICY sched_update ON public.schedules FOR UPDATE TO authenticated
  USING (business_id = (SELECT public.get_my_business_id()) AND (SELECT public.has_perm('schedule')));

DROP POLICY IF EXISTS assign_insert ON public.assignments;
CREATE POLICY assign_insert ON public.assignments FOR INSERT TO authenticated
  WITH CHECK (schedule_id IN (SELECT s.id FROM public.schedules s WHERE s.business_id = (SELECT public.get_my_business_id()))
              AND (SELECT public.has_perm('schedule')));
DROP POLICY IF EXISTS assign_update ON public.assignments;
CREATE POLICY assign_update ON public.assignments FOR UPDATE TO authenticated
  USING (schedule_id IN (SELECT s.id FROM public.schedules s WHERE s.business_id = (SELECT public.get_my_business_id()))
         AND (SELECT public.has_perm('schedule')));
DROP POLICY IF EXISTS assign_delete ON public.assignments;
CREATE POLICY assign_delete ON public.assignments FOR DELETE TO authenticated
  USING (schedule_id IN (SELECT s.id FROM public.schedules s WHERE s.business_id = (SELECT public.get_my_business_id()))
         AND (SELECT public.has_perm('schedule')));

-- availability (manager submitting on behalf) → schedule
DROP POLICY IF EXISTS avail_insert_manager ON public.availability_submissions;
CREATE POLICY avail_insert_manager ON public.availability_submissions FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_perm('schedule'))
              AND business_id = (SELECT public.get_my_business_id())
              AND EXISTS (SELECT 1 FROM public.profiles p
                          WHERE p.id = availability_submissions.employee_id
                            AND p.business_id = (SELECT public.get_my_business_id()) AND NOT p.is_deleted));
DROP POLICY IF EXISTS avail_update_manager ON public.availability_submissions;
CREATE POLICY avail_update_manager ON public.availability_submissions FOR UPDATE TO authenticated
  USING ((SELECT public.has_perm('schedule')) AND business_id = (SELECT public.get_my_business_id()))
  WITH CHECK ((SELECT public.has_perm('schedule'))
              AND business_id = (SELECT public.get_my_business_id())
              AND EXISTS (SELECT 1 FROM public.profiles p
                          WHERE p.id = availability_submissions.employee_id
                            AND p.business_id = (SELECT public.get_my_business_id()) AND NOT p.is_deleted));

-- vacations → requests (employees keep their own)
DROP POLICY IF EXISTS vac_insert ON public.vacations;
CREATE POLICY vac_insert ON public.vacations FOR INSERT TO authenticated
  WITH CHECK (business_id = (SELECT public.get_my_business_id())
              AND (employee_id = (SELECT auth.uid()) OR (SELECT public.has_perm('requests'))));
DROP POLICY IF EXISTS vac_update ON public.vacations;
CREATE POLICY vac_update ON public.vacations FOR UPDATE TO authenticated
  USING (business_id = (SELECT public.get_my_business_id()) AND (SELECT public.has_perm('requests')));
DROP POLICY IF EXISTS vac_delete ON public.vacations;
CREATE POLICY vac_delete ON public.vacations FOR DELETE TO authenticated
  USING (business_id = (SELECT public.get_my_business_id())
         AND (employee_id = (SELECT auth.uid()) OR (SELECT public.has_perm('requests'))));

-- swaps / swap_requests / join requests → requests
DROP POLICY IF EXISTS sr_insert ON public.swap_requests;
CREATE POLICY sr_insert ON public.swap_requests FOR INSERT TO authenticated
  WITH CHECK (business_id = (SELECT public.get_my_business_id())
              AND (requester_id = (SELECT auth.uid()) OR (SELECT public.has_perm('requests'))));
DROP POLICY IF EXISTS sr_update ON public.swap_requests;
CREATE POLICY sr_update ON public.swap_requests FOR UPDATE TO authenticated
  USING (business_id = (SELECT public.get_my_business_id()) AND (SELECT public.has_perm('requests')));

DROP POLICY IF EXISTS swaps_insert ON public.swaps;
CREATE POLICY swaps_insert ON public.swaps FOR INSERT TO authenticated
  WITH CHECK (business_id = (SELECT public.get_my_business_id())
              AND (giver_id = (SELECT auth.uid()) OR taker_id = (SELECT auth.uid())
                   OR (SELECT public.has_perm('requests'))));
DROP POLICY IF EXISTS swaps_update ON public.swaps;
CREATE POLICY swaps_update ON public.swaps FOR UPDATE TO authenticated
  USING (business_id = (SELECT public.get_my_business_id())
         AND (giver_id = (SELECT auth.uid()) OR taker_id = (SELECT auth.uid())
              OR (SELECT public.has_perm('requests'))));

DROP POLICY IF EXISTS join_req_update ON public.shift_join_requests;
CREATE POLICY join_req_update ON public.shift_join_requests FOR UPDATE TO authenticated
  USING (business_id = (SELECT public.get_my_business_id()) AND (SELECT public.has_perm('requests')));
DROP POLICY IF EXISTS join_req_delete ON public.shift_join_requests;
CREATE POLICY join_req_delete ON public.shift_join_requests FOR DELETE TO authenticated
  USING (business_id = (SELECT public.get_my_business_id())
         AND (employee_id = (SELECT auth.uid()) OR (SELECT public.has_perm('requests'))));

-- profiles / invitations → employees
DROP POLICY IF EXISTS profiles_update_self ON public.profiles;
CREATE POLICY profiles_update_self ON public.profiles FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid())
         OR ((SELECT public.has_perm('employees')) AND business_id = (SELECT public.get_my_business_id())));
DROP POLICY IF EXISTS profiles_delete ON public.profiles;
CREATE POLICY profiles_delete ON public.profiles FOR DELETE TO authenticated
  USING (business_id = (SELECT public.get_my_business_id()) AND (SELECT public.has_perm('employees'))
         AND (role = 'employee' OR (SELECT public.is_business_owner())));

DROP POLICY IF EXISTS inv_insert_admin ON public.invitations;
CREATE POLICY inv_insert_admin ON public.invitations FOR INSERT TO authenticated
  WITH CHECK (business_id = (SELECT public.get_my_business_id())
              AND (SELECT public.has_perm('employees'))
              AND (role = 'employee' OR (SELECT public.is_business_owner())));
DROP POLICY IF EXISTS inv_update_admin ON public.invitations;
CREATE POLICY inv_update_admin ON public.invitations FOR UPDATE TO authenticated
  USING (business_id = (SELECT public.get_my_business_id()) AND (SELECT public.has_perm('employees')))
  WITH CHECK (business_id = (SELECT public.get_my_business_id())
              AND (role = 'employee' OR (SELECT public.is_business_owner())));
DROP POLICY IF EXISTS inv_delete_admin ON public.invitations;
CREATE POLICY inv_delete_admin ON public.invitations FOR DELETE TO authenticated
  USING (business_id = (SELECT public.get_my_business_id()) AND (SELECT public.has_perm('employees')));

-- shift config / stations → settings; who-works-where → employees;
-- station managers → owner only
DROP POLICY IF EXISTS shift_types_write_mgr ON public.shift_types;
CREATE POLICY shift_types_write_mgr ON public.shift_types FOR ALL TO authenticated
  USING ((SELECT public.has_perm('settings')) AND business_id = (SELECT public.get_my_business_id()))
  WITH CHECK ((SELECT public.has_perm('settings')) AND business_id = (SELECT public.get_my_business_id()));
DROP POLICY IF EXISTS std_overrides_write_mgr ON public.shift_type_day_overrides;
CREATE POLICY std_overrides_write_mgr ON public.shift_type_day_overrides FOR ALL TO authenticated
  USING ((SELECT public.has_perm('settings')) AND EXISTS (SELECT 1 FROM public.shift_types t
         WHERE t.id = shift_type_id AND t.business_id = (SELECT public.get_my_business_id())))
  WITH CHECK ((SELECT public.has_perm('settings')) AND EXISTS (SELECT 1 FROM public.shift_types t
         WHERE t.id = shift_type_id AND t.business_id = (SELECT public.get_my_business_id())));
DROP POLICY IF EXISTS stations_write_mgr ON public.stations;
CREATE POLICY stations_write_mgr ON public.stations FOR ALL TO authenticated
  USING ((SELECT public.has_perm('settings')) AND business_id = (SELECT public.get_my_business_id()))
  WITH CHECK ((SELECT public.has_perm('settings')) AND business_id = (SELECT public.get_my_business_id()));
DROP POLICY IF EXISTS emp_stations_write_mgr ON public.employee_stations;
CREATE POLICY emp_stations_write_mgr ON public.employee_stations FOR ALL TO authenticated
  USING ((SELECT public.has_perm('employees')) AND EXISTS (SELECT 1 FROM public.stations s
         WHERE s.id = station_id AND s.business_id = (SELECT public.get_my_business_id())))
  WITH CHECK ((SELECT public.has_perm('employees'))
              AND EXISTS (SELECT 1 FROM public.stations s
                          WHERE s.id = station_id AND s.business_id = (SELECT public.get_my_business_id()))
              AND EXISTS (SELECT 1 FROM public.profiles p
                          WHERE p.id = profile_id AND p.business_id = (SELECT public.get_my_business_id())));
DROP POLICY IF EXISTS station_mgrs_write_mgr ON public.station_managers;
CREATE POLICY station_mgrs_write_mgr ON public.station_managers FOR ALL TO authenticated
  USING ((SELECT public.is_business_owner()) AND EXISTS (SELECT 1 FROM public.stations s
         WHERE s.id = station_id AND s.business_id = (SELECT public.get_my_business_id())))
  WITH CHECK ((SELECT public.is_business_owner())
              AND EXISTS (SELECT 1 FROM public.stations s
                          WHERE s.id = station_id AND s.business_id = (SELECT public.get_my_business_id()))
              AND EXISTS (SELECT 1 FROM public.profiles p
                          WHERE p.id = profile_id AND p.business_id = (SELECT public.get_my_business_id())));
