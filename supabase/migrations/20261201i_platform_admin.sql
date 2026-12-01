-- Platform admin (super admin) — opening new businesses and an activity log.
-- business_invitations has RLS with no policies, so everything goes through
-- these SECURITY DEFINER functions, each gated on is_platform_admin()
-- (super admin + AAL2). Nothing here reads a business's own data.

-- New-business invite: returns the token for the link /?biz_invite=<token>.
CREATE OR REPLACE FUNCTION public.platform_create_biz_invite(p_email text, p_note text, p_days int DEFAULT 14)
RETURNS TABLE(id uuid, token text, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_tok text; v_id uuid; v_exp timestamptz;
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'not allowed'; END IF;
  p_email := lower(trim(coalesce(p_email, '')));
  IF p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'כתובת מייל לא תקינה'; END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > 60 THEN p_days := 14; END IF;
  v_tok := encode(extensions.gen_random_bytes(24), 'hex');
  v_exp := now() + make_interval(days => p_days);
  INSERT INTO public.business_invitations (token, email, note, status, invited_by, expires_at)
  VALUES (v_tok, p_email, nullif(trim(coalesce(p_note, '')), ''), 'pending', auth.uid(), v_exp)
  RETURNING business_invitations.id INTO v_id;
  INSERT INTO public.platform_events (actor_id, action, details)
  VALUES (auth.uid(), 'biz_invite_created', jsonb_build_object('invite_id', v_id, 'email', p_email, 'days', p_days));
  RETURN QUERY SELECT v_id, v_tok, v_exp;
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_biz_invites()
RETURNS TABLE(id uuid, token text, email text, note text, status text, created_at timestamptz,
              expires_at timestamptz, used_at timestamptz, business_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'not allowed'; END IF;
  RETURN QUERY
    SELECT i.id,
           CASE WHEN i.status = 'pending' AND i.expires_at > now() THEN i.token END,
           i.email, i.note,
           CASE WHEN i.status = 'pending' AND i.expires_at <= now() THEN 'expired' ELSE i.status END,
           i.created_at, i.expires_at, i.used_at, b.name
      FROM public.business_invitations i
      LEFT JOIN public.businesses b ON b.id = i.business_id
     ORDER BY i.created_at DESC
     LIMIT 200;
END;
$$;

-- Revoke = status change (no DELETE).
CREATE OR REPLACE FUNCTION public.platform_revoke_biz_invite(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'not allowed'; END IF;
  UPDATE public.business_invitations SET status = 'revoked' WHERE id = p_id AND status = 'pending';
  IF FOUND THEN
    INSERT INTO public.platform_events (actor_id, action, details)
    VALUES (auth.uid(), 'biz_invite_revoked', jsonb_build_object('invite_id', p_id));
  END IF;
END;
$$;

-- Platform activity: plan changes and invites, plus businesses opened (from
-- the invitations table), newest first.
CREATE OR REPLACE FUNCTION public.platform_activity(p_limit int DEFAULT 100)
RETURNS TABLE(at timestamptz, action text, business_name text, details jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'not allowed'; END IF;
  RETURN QUERY
    SELECT * FROM (
      SELECT e.created_at, e.action, b.name, e.details
        FROM public.platform_events e
        LEFT JOIN public.businesses b ON b.id = e.business_id
      UNION ALL
      SELECT i.used_at, 'business_opened'::text, b.name, jsonb_build_object('email', i.email)
        FROM public.business_invitations i
        JOIN public.businesses b ON b.id = i.business_id
       WHERE i.status = 'used' AND i.used_at IS NOT NULL
    ) x
    ORDER BY 1 DESC
    LIMIT least(greatest(coalesce(p_limit, 100), 1), 500);
END;
$$;

REVOKE ALL ON FUNCTION public.platform_create_biz_invite(text, text, int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_biz_invites() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_revoke_biz_invite(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_activity(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_create_biz_invite(text, text, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_biz_invites() TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_revoke_biz_invite(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_activity(int) TO authenticated;
