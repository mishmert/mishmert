-- Multi-tenant 1e (part 2) — optional stations.
--
-- • businesses.stations_enabled — off by default; a business without stations
--   works exactly as before.
-- • A station is a set of shift types (shift_types.station_id). Shift keys stay
--   unique per business so assignments.shift keeps meaning one thing.
-- • profiles.station_ids        — stations an employee may work (NULL = all).
--   profiles.manage_station_ids — stations a manager may schedule (NULL = all).
--   Arrays instead of the link tables so removing a station from someone is an
--   UPDATE, never a DELETE.
-- • Only the owner sets a manager's station scope; only managers with the
--   "employees" permission set an employee's stations.
-- • Assignments writes are limited to the manager's stations.

ALTER TABLE public.businesses ADD COLUMN IF NOT EXISTS stations_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS station_ids uuid[];
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS manage_station_ids uuid[];

CREATE UNIQUE INDEX IF NOT EXISTS shift_types_business_key_uq ON public.shift_types (business_id, key);
DROP INDEX IF EXISTS public.shift_types_key_uq;

-- Role / permissions / station scope guard (replaces the 1e part 1 version).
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
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.restrict_role_permission_changes() FROM PUBLIC, anon, authenticated;

-- May the caller write assignments for this shift key?
CREATE OR REPLACE FUNCTION public.can_write_shift(p_shift text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles me
    JOIN public.businesses b ON b.id = me.business_id
    WHERE me.id = auth.uid()
      AND (
        b.owner_id = me.id
        OR me.manage_station_ids IS NULL
        OR NOT b.stations_enabled
        OR EXISTS (SELECT 1 FROM public.shift_types t
                   WHERE t.business_id = b.id AND t.key = p_shift
                     AND (t.station_id IS NULL OR t.station_id = ANY (me.manage_station_ids)))
      ));
$$;
REVOKE ALL ON FUNCTION public.can_write_shift(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_write_shift(text) TO authenticated;

DROP POLICY IF EXISTS assign_insert ON public.assignments;
CREATE POLICY assign_insert ON public.assignments FOR INSERT TO authenticated
  WITH CHECK (schedule_id IN (SELECT s.id FROM public.schedules s WHERE s.business_id = (SELECT public.get_my_business_id()))
              AND (SELECT public.has_perm('schedule'))
              AND public.can_write_shift(shift));
DROP POLICY IF EXISTS assign_update ON public.assignments;
CREATE POLICY assign_update ON public.assignments FOR UPDATE TO authenticated
  USING (schedule_id IN (SELECT s.id FROM public.schedules s WHERE s.business_id = (SELECT public.get_my_business_id()))
         AND (SELECT public.has_perm('schedule'))
         AND public.can_write_shift(shift))
  WITH CHECK (public.can_write_shift(shift));
DROP POLICY IF EXISTS assign_delete ON public.assignments;
CREATE POLICY assign_delete ON public.assignments FOR DELETE TO authenticated
  USING (schedule_id IN (SELECT s.id FROM public.schedules s WHERE s.business_id = (SELECT public.get_my_business_id()))
         AND (SELECT public.has_perm('schedule'))
         AND public.can_write_shift(shift));
