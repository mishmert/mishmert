-- Job roles: each assignment can sit in an explicit role (מאבטח / בודק …).
-- NULL = no role (businesses without roles, or a general slot). Written by the
-- same assignment policies as the rest of the row.
ALTER TABLE public.assignments
  ADD COLUMN IF NOT EXISTS role_id uuid REFERENCES public.job_roles(id) ON DELETE SET NULL;
