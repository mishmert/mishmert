-- Default blocks applied after the deadline were stored as an object
-- ({"1|night": true, ...}) while the app expects slots as an array of
-- {day, date, shift, reason}. The schedule screen crashed on it
-- (Sentry 29e9c1f9: "(C.slots || []).slice is not a function").
-- 1) auto_apply_default_blocks now writes the array shape.
-- 2) Rows already written in the object shape are converted in place.

CREATE OR REPLACE FUNCTION public.auto_apply_default_blocks(p_week_start date, p_business_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  rec RECORD;
  slots JSONB;
  inserted_count INT := 0;
BEGIN
  FOR rec IN
    SELECT p.id, p.default_blocks
    FROM public.profiles p
    WHERE p.business_id = p_business_id
      AND p.is_deleted = false
      AND p.default_blocks IS NOT NULL
      AND jsonb_typeof(p.default_blocks) = 'array'
      AND jsonb_array_length(p.default_blocks) > 0
      AND NOT EXISTS (
        SELECT 1 FROM public.availability_submissions a
        WHERE a.employee_id = p.id AND a.week_start = p_week_start
      )
  LOOP
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'day',    (d->>'day')::int,
             'date',   to_char(p_week_start + (d->>'day')::int, 'YYYY-MM-DD'),
             'shift',  d->>'shift',
             'reason', '')), '[]'::jsonb)
      INTO slots
      FROM jsonb_array_elements(rec.default_blocks) d;

    INSERT INTO public.availability_submissions
      (employee_id, business_id, week_start, slots, note)
    VALUES
      (rec.id, p_business_id, p_week_start, slots, 'הוחל אוטומטית מברירת המחדל')
    ON CONFLICT (employee_id, week_start) DO NOTHING;

    inserted_count := inserted_count + 1;
  END LOOP;
  RETURN inserted_count;
END;
$function$;

UPDATE public.availability_submissions a
   SET slots = (
     SELECT COALESCE(jsonb_agg(jsonb_build_object(
              'day',    split_part(k, '|', 1)::int,
              'date',   to_char(a.week_start + split_part(k, '|', 1)::int, 'YYYY-MM-DD'),
              'shift',  split_part(k, '|', 2),
              'reason', '')), '[]'::jsonb)
       FROM jsonb_object_keys(a.slots) k
   )
 WHERE jsonb_typeof(a.slots) = 'object';
