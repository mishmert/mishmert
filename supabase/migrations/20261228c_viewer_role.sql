-- Read-only role "viewer" (צפייה בלבד): sees published schedules, submits nothing,
-- is never scheduled. The app hides the request screens; the DB rejects the writes.

ALTER TABLE public.profiles DROP CONSTRAINT profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check
  CHECK (role = ANY (ARRAY['admin','manager','employee','viewer']));
ALTER TABLE public.invitations DROP CONSTRAINT invitations_role_check;
ALTER TABLE public.invitations ADD CONSTRAINT invitations_role_check
  CHECK (role = ANY (ARRAY['employee','admin','manager','viewer']));

CREATE OR REPLACE FUNCTION public.is_viewer()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'viewer');
$function$;
REVOKE EXECUTE ON FUNCTION public.is_viewer() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_viewer() TO authenticated;

CREATE OR REPLACE FUNCTION public.block_viewer_writes()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public.is_viewer() THEN
    RAISE EXCEPTION 'למשתמש צפייה בלבד אין הרשאה לפעולה הזו';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.block_viewer_writes() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['availability_submissions','vacations','swap_requests','swaps','shift_join_requests'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_block_viewer_writes ON public.%I', t);
    EXECUTE format('CREATE TRIGGER trg_block_viewer_writes BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.block_viewer_writes()', t);
  END LOOP;
END $$;
