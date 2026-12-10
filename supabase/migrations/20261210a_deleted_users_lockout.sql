-- A soft-deleted profile (is_deleted = true) loses all access to its business:
-- it can still read its own profile row (so the app can tell it was removed),
-- but every business-scoped RLS check now treats it as having no business / no role.
-- It also cannot un-delete itself.

CREATE OR REPLACE FUNCTION public.get_my_business_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT business_id FROM public.profiles
   WHERE id = auth.uid() AND NOT COALESCE(is_deleted, false);
$function$;

CREATE OR REPLACE FUNCTION public.my_business_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT business_id FROM public.profiles
   WHERE id = auth.uid() AND NOT COALESCE(is_deleted, false)
$function$;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('admin','manager') AND NOT COALESCE(is_deleted, false));
$function$;

CREATE OR REPLACE FUNCTION public.is_manager()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
     WHERE id = auth.uid() AND role IN ('admin','manager') AND NOT COALESCE(is_deleted, false)
  )
$function$;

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
    -- Narrow exception: first-time transition from "unassigned" to a business
    -- they themselves own (the "register a new business" flow).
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
  END IF;
  RETURN NEW;
END;
$function$;
