-- Applied to production 2026-11-30 via Supabase MCP (migration avail_manager_submit_on_behalf).
-- Managers can submit/update availability (constraints) on behalf of employees
-- of their own business. Requires an admin/manager AAL2 session (is_admin_aal2).
ALTER TABLE public.availability_submissions
  ADD COLUMN IF NOT EXISTS submitted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

-- submitted_by is always the real caller, set server-side (cannot be spoofed).
CREATE OR REPLACE FUNCTION public.set_avail_submitted_by()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
BEGIN
  NEW.submitted_by := auth.uid();
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.set_avail_submitted_by() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_avail_submitted_by ON public.availability_submissions;
CREATE TRIGGER trg_avail_submitted_by
  BEFORE INSERT OR UPDATE ON public.availability_submissions
  FOR EACH ROW EXECUTE FUNCTION public.set_avail_submitted_by();

DROP POLICY IF EXISTS avail_insert_manager ON public.availability_submissions;
CREATE POLICY avail_insert_manager ON public.availability_submissions
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.is_admin_aal2())
    AND business_id = (SELECT public.get_my_business_id())
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = employee_id
                AND p.business_id = (SELECT public.get_my_business_id()) AND NOT p.is_deleted)
  );

DROP POLICY IF EXISTS avail_update_manager ON public.availability_submissions;
CREATE POLICY avail_update_manager ON public.availability_submissions
  FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_aal2()) AND business_id = (SELECT public.get_my_business_id()))
  WITH CHECK (
    (SELECT public.is_admin_aal2())
    AND business_id = (SELECT public.get_my_business_id())
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = employee_id
                AND p.business_id = (SELECT public.get_my_business_id()) AND NOT p.is_deleted)
  );

-- Verified 2026-11-30 in a rolled-back transaction:
--   admin+aal2 → insert/update for employee OK, submitted_by = admin
--   employee for another employee → blocked by RLS
--   admin with aal1 only → blocked by RLS
