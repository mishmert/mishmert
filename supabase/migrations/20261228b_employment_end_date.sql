-- End of employment: a manager sets the employee's last day.
-- From that date on the app never schedules them (RULES.exclusion), and on that
-- date a daily job soft-deletes the profile (is_deleted = true), which already
-- removes all access (see 20261210a_deleted_users_lockout). Nothing is DELETEd.

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS employment_end_date date;

-- A user can't set or clear their own end date.
CREATE OR REPLACE FUNCTION public.prevent_profile_self_privilege_escalation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  claiming_own_new_business boolean := false;
BEGIN
  IF NEW.id = auth.uid() AND current_setting('app.bypass_self_escalation_check', true) IS DISTINCT FROM 'true' THEN
    IF OLD.business_id IS NULL AND NEW.business_id IS NOT NULL THEN
      SELECT (owner_id = auth.uid()) INTO claiming_own_new_business
      FROM public.businesses WHERE id = NEW.business_id;
    END IF;

    IF NOT COALESCE(claiming_own_new_business, false) THEN
      IF NEW.role IS DISTINCT FROM OLD.role THEN
        RAISE EXCEPTION 'לא ניתן לשנות את התפקיד של עצמך';
      END IF;
      IF NEW.business_id IS DISTINCT FROM OLD.business_id THEN
        RAISE EXCEPTION 'לא ניתן לשנות את העסק של עצמך';
      END IF;
    END IF;

    IF COALESCE(NEW.is_deleted, false) IS DISTINCT FROM COALESCE(OLD.is_deleted, false) THEN
      RAISE EXCEPTION 'לא ניתן לשנות את סטטוס המחיקה של עצמך';
    END IF;
    IF NEW.employment_end_date IS DISTINCT FROM OLD.employment_end_date THEN
      RAISE EXCEPTION 'לא ניתן לשנות את תאריך סיום ההעסקה של עצמך';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- Soft-delete everyone whose last day has arrived (Israel date). Never the owner.
CREATE OR REPLACE FUNCTION public.apply_employment_end_dates()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  n integer;
BEGIN
  UPDATE public.profiles p
     SET is_deleted = true
   WHERE p.employment_end_date IS NOT NULL
     AND p.employment_end_date <= (now() AT TIME ZONE 'Asia/Jerusalem')::date
     AND NOT COALESCE(p.is_deleted, false)
     AND NOT EXISTS (SELECT 1 FROM public.businesses b WHERE b.owner_id = p.id);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.apply_employment_end_dates() FROM PUBLIC, anon, authenticated;

-- Hourly, so the day it applies is right whatever the UTC offset.
SELECT cron.schedule('apply-employment-end-dates', '7 * * * *', 'SELECT public.apply_employment_end_dates();');
