-- Multi-tenant phase 1a — configurable stations / shift types (additive only).
-- Design: docs/multi-tenant/01-data-model.md
-- Nothing in the app reads these yet: every business keeps config_version = 1
-- (the hard-coded constants) until phase 1b switches it deliberately.

-- ── 1. Business-level settings ───────────────────────────────────────────
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS work_days      smallint[] NOT NULL DEFAULT '{0,1,2,3,4}',
  ADD COLUMN IF NOT EXISTS weekend_days   smallint[] NOT NULL DEFAULT '{5,6}',
  ADD COLUMN IF NOT EXISTS timezone       text       NOT NULL DEFAULT 'Asia/Jerusalem',
  ADD COLUMN IF NOT EXISTS rules          jsonb      NOT NULL DEFAULT
    '{"min_rest_hours": 8, "max_consecutive_days": 6, "one_shift_per_day": true, "max_shifts_per_week": null}',
  ADD COLUMN IF NOT EXISTS config_version smallint   NOT NULL DEFAULT 1;

-- ── 2. Stations ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.stations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id  uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  display_name text CHECK (display_name IS NULL OR length(display_name) BETWEEN 1 AND 80),
  color        text,
  sort_order   smallint NOT NULL DEFAULT 0,
  active       boolean  NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stations_business_idx ON public.stations(business_id);

-- ── 3. Shift types ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.shift_types (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  station_id  uuid REFERENCES public.stations(id) ON DELETE CASCADE, -- null = all stations
  key         text NOT NULL CHECK (key ~ '^[a-z0-9_]{1,32}$'),
  label       text NOT NULL CHECK (length(label) BETWEEN 1 AND 40),
  kind        text NOT NULL CHECK (kind IN ('morning', 'day', 'evening', 'night')),
  block_group text CHECK (block_group IS NULL OR block_group ~ '^[a-z0-9_]{1,32}$'),
  start_time  time NOT NULL,
  end_time    time NOT NULL,            -- end < start ⇒ crosses midnight
  days        smallint[] NOT NULL DEFAULT '{0,1,2,3,4,5,6}',
  headcount   smallint NOT NULL DEFAULT 1 CHECK (headcount BETWEEN 0 AND 50),
  color       text,
  sort_order  smallint NOT NULL DEFAULT 0,
  active      boolean  NOT NULL DEFAULT true
);
-- one key per business per station (NULLS NOT DISTINCT: one business-wide key)
CREATE UNIQUE INDEX IF NOT EXISTS shift_types_key_uq
  ON public.shift_types (business_id, station_id, key) NULLS NOT DISTINCT;
CREATE INDEX IF NOT EXISTS shift_types_station_idx ON public.shift_types(station_id);

CREATE TABLE IF NOT EXISTS public.shift_type_day_overrides (
  shift_type_id uuid NOT NULL REFERENCES public.shift_types(id) ON DELETE CASCADE,
  dow           smallint NOT NULL CHECK (dow BETWEEN 0 AND 6),
  start_time    time,
  end_time      time,
  headcount     smallint CHECK (headcount IS NULL OR headcount BETWEEN 0 AND 50),
  PRIMARY KEY (shift_type_id, dow)
);

-- ── 4. Who may work where / who manages what ────────────────────────────
CREATE TABLE IF NOT EXISTS public.employee_stations (
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  station_id uuid NOT NULL REFERENCES public.stations(id) ON DELETE CASCADE,
  PRIMARY KEY (profile_id, station_id)
);
CREATE INDEX IF NOT EXISTS employee_stations_station_idx ON public.employee_stations(station_id);

CREATE TABLE IF NOT EXISTS public.station_managers (
  station_id uuid NOT NULL REFERENCES public.stations(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  PRIMARY KEY (station_id, profile_id)
);
CREATE INDEX IF NOT EXISTS station_managers_profile_idx ON public.station_managers(profile_id);

-- ── 5. Assignments may belong to a station (null = business-wide) ───────
ALTER TABLE public.assignments
  ADD COLUMN IF NOT EXISTS station_id uuid REFERENCES public.stations(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS assignments_station_idx ON public.assignments(station_id);

-- ── 6. RLS ───────────────────────────────────────────────────────────────
ALTER TABLE public.stations                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_types              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_type_day_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_stations        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.station_managers         ENABLE ROW LEVEL SECURITY;

-- Stations: the real name is for managers only. Employees use
-- get_my_stations_public() (display name only).
CREATE POLICY stations_select_mgr ON public.stations FOR SELECT TO authenticated
  USING ((SELECT public.is_admin_aal2()) AND business_id = (SELECT public.get_my_business_id()));
CREATE POLICY stations_write_mgr ON public.stations FOR ALL TO authenticated
  USING ((SELECT public.is_admin_aal2()) AND business_id = (SELECT public.get_my_business_id()))
  WITH CHECK ((SELECT public.is_admin_aal2()) AND business_id = (SELECT public.get_my_business_id()));

-- Shift types / overrides: everyone in the business reads; managers write.
CREATE POLICY shift_types_select ON public.shift_types FOR SELECT TO authenticated
  USING (business_id = (SELECT public.get_my_business_id()));
CREATE POLICY shift_types_write_mgr ON public.shift_types FOR ALL TO authenticated
  USING ((SELECT public.is_admin_aal2()) AND business_id = (SELECT public.get_my_business_id()))
  WITH CHECK ((SELECT public.is_admin_aal2()) AND business_id = (SELECT public.get_my_business_id()));

CREATE POLICY std_overrides_select ON public.shift_type_day_overrides FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.shift_types t WHERE t.id = shift_type_id
                 AND t.business_id = (SELECT public.get_my_business_id())));
CREATE POLICY std_overrides_write_mgr ON public.shift_type_day_overrides FOR ALL TO authenticated
  USING ((SELECT public.is_admin_aal2()) AND EXISTS (SELECT 1 FROM public.shift_types t
         WHERE t.id = shift_type_id AND t.business_id = (SELECT public.get_my_business_id())))
  WITH CHECK ((SELECT public.is_admin_aal2()) AND EXISTS (SELECT 1 FROM public.shift_types t
         WHERE t.id = shift_type_id AND t.business_id = (SELECT public.get_my_business_id())));

-- employee_stations / station_managers: same business reads, managers write.
CREATE POLICY emp_stations_select ON public.employee_stations FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.stations s WHERE s.id = station_id
                 AND s.business_id = (SELECT public.get_my_business_id())));
CREATE POLICY emp_stations_write_mgr ON public.employee_stations FOR ALL TO authenticated
  USING ((SELECT public.is_admin_aal2()) AND EXISTS (SELECT 1 FROM public.stations s
         WHERE s.id = station_id AND s.business_id = (SELECT public.get_my_business_id())))
  WITH CHECK ((SELECT public.is_admin_aal2())
    AND EXISTS (SELECT 1 FROM public.stations s WHERE s.id = station_id
                AND s.business_id = (SELECT public.get_my_business_id()))
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = profile_id
                AND p.business_id = (SELECT public.get_my_business_id())));

CREATE POLICY station_mgrs_select ON public.station_managers FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.stations s WHERE s.id = station_id
                 AND s.business_id = (SELECT public.get_my_business_id())));
CREATE POLICY station_mgrs_write_mgr ON public.station_managers FOR ALL TO authenticated
  USING ((SELECT public.is_admin_aal2()) AND EXISTS (SELECT 1 FROM public.stations s
         WHERE s.id = station_id AND s.business_id = (SELECT public.get_my_business_id())))
  WITH CHECK ((SELECT public.is_admin_aal2())
    AND EXISTS (SELECT 1 FROM public.stations s WHERE s.id = station_id
                AND s.business_id = (SELECT public.get_my_business_id()))
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = profile_id
                AND p.business_id = (SELECT public.get_my_business_id())));

-- Employees' view of stations: display name only, own business only.
CREATE OR REPLACE FUNCTION public.get_my_stations_public()
RETURNS TABLE (id uuid, name text, color text, sort_order smallint, active boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT s.id, coalesce(s.display_name, s.name), s.color, s.sort_order, s.active
  FROM public.stations s
  WHERE s.business_id = (SELECT public.get_my_business_id())
  ORDER BY s.sort_order, s.created_at;
$$;
REVOKE EXECUTE ON FUNCTION public.get_my_stations_public() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.get_my_stations_public() TO authenticated;

-- ── 7. Copy the current SOC setup (data only; config_version stays 1) ───
DO $$
DECLARE
  biz constant uuid := 'e9890707-0481-488c-846d-d75439b2ad94';
  st uuid; m uuid; n uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.businesses WHERE id = biz) THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.shift_types WHERE business_id = biz) THEN RETURN; END IF;

  UPDATE public.businesses
     SET work_days = '{0,1,2,3,4,5,6}', weekend_days = '{5,6}'
   WHERE id = biz;

  INSERT INTO public.stations (business_id, name, sort_order)
  VALUES (biz, 'כללי', 0) RETURNING id INTO st;

  INSERT INTO public.shift_types (business_id, key, label, kind, block_group, start_time, end_time, days, headcount, color, sort_order)
  VALUES (biz, 'morning', 'בוקר', 'morning', 'morning', '06:45', '15:00', '{0,1,2,3,4,5,6}', 2, '#F59E0B', 0)
  RETURNING id INTO m;
  INSERT INTO public.shift_types (business_id, key, label, kind, block_group, start_time, end_time, days, headcount, color, sort_order)
  VALUES (biz, 'morning2', 'בוקר ב׳', 'morning', 'morning', '08:45', '17:00', '{0,1,2,3,4}', 1, '#F97316', 1);
  INSERT INTO public.shift_types (business_id, key, label, kind, block_group, start_time, end_time, days, headcount, color, sort_order)
  VALUES (biz, 'afternoon', 'צהריים', 'evening', 'afternoon', '14:45', '23:00', '{0,1,2,3,4}', 1, '#10B981', 2);
  INSERT INTO public.shift_types (business_id, key, label, kind, block_group, start_time, end_time, days, headcount, color, sort_order)
  VALUES (biz, 'night', 'לילה', 'night', 'night', '22:45', '07:00', '{0,1,2,3,4,5,6}', 1, '#6366F1', 3)
  RETURNING id INTO n;

  INSERT INTO public.shift_type_day_overrides (shift_type_id, dow, start_time, end_time, headcount) VALUES
    (m, 5, '07:30', '19:30', 1),
    (m, 6, '07:10', '19:10', 1),
    (n, 4, '22:45', '07:40', NULL),
    (n, 5, '19:20', '07:20', 1),
    (n, 6, '19:00', '07:00', 1);
END $$;
