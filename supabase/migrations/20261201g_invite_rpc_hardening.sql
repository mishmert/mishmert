-- Invitation RPCs: signed-in callers only, and only for themselves.
-- signUp auto-confirms (session returned), so the app always calls these as the
-- new user. Before: anon could call them with any p_user_id plus a valid token
-- and attach someone else's account to a business.

CREATE OR REPLACE FUNCTION public.consume_invitation(p_token text, p_user_id uuid)
 RETURNS TABLE(success boolean, business_id uuid, role text, error_reason text)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  inv RECORD;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
    RETURN QUERY SELECT FALSE, NULL::UUID, NULL::TEXT, 'invalid_user'::TEXT;
    RETURN;
  END IF;

  PERFORM set_config('app.bypass_self_escalation_check', 'true', true);

  SELECT * INTO inv FROM public.invitations WHERE token = p_token LIMIT 1;
  IF NOT FOUND THEN
    RETURN QUERY SELECT FALSE, NULL::UUID, NULL::TEXT, 'invalid_token'::TEXT;
    RETURN;
  END IF;
  IF inv.status != 'pending' THEN
    RETURN QUERY SELECT FALSE, NULL::UUID, NULL::TEXT, inv.status::TEXT;
    RETURN;
  END IF;
  IF inv.expires_at < NOW() THEN
    UPDATE public.invitations SET status = 'expired' WHERE id = inv.id;
    RETURN QUERY SELECT FALSE, NULL::UUID, NULL::TEXT, 'expired'::TEXT;
    RETURN;
  END IF;

  UPDATE public.invitations
    SET status = 'used', used_at = NOW(), used_by = p_user_id
    WHERE id = inv.id;
  UPDATE public.profiles
    SET business_id = inv.business_id, role = inv.role, name = COALESCE(inv.name, name)
    WHERE id = p_user_id;

  RETURN QUERY SELECT TRUE, inv.business_id, inv.role, NULL::TEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_business_via_invite(p_token text, p_business_name text, p_user_id uuid)
 RETURNS TABLE(success boolean, error_reason text, new_business_id uuid)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE inv record; v_new_biz_id uuid;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
    RETURN QUERY SELECT false, 'invalid_user'::text, null::uuid; RETURN;
  END IF;

  PERFORM set_config('app.bypass_self_escalation_check', 'true', true);

  SELECT * INTO inv FROM public.business_invitations WHERE token = p_token LIMIT 1;
  IF NOT FOUND THEN RETURN QUERY SELECT false, 'invalid_token'::text, null::uuid; RETURN; END IF;
  IF inv.status != 'pending' THEN RETURN QUERY SELECT false, inv.status, null::uuid; RETURN; END IF;
  IF inv.expires_at < now() THEN
    UPDATE public.business_invitations SET status='expired' WHERE id=inv.id;
    RETURN QUERY SELECT false, 'expired'::text, null::uuid; RETURN;
  END IF;

  INSERT INTO public.businesses (name, owner_id, invite_code)
  VALUES (p_business_name, p_user_id, replace(gen_random_uuid()::text, '-', ''))
  RETURNING id INTO v_new_biz_id;

  UPDATE public.business_invitations
    SET status='used', used_by=p_user_id, used_at=now(), business_id=v_new_biz_id
    WHERE id=inv.id;

  UPDATE public.profiles SET business_id = v_new_biz_id, role = 'admin' WHERE id = p_user_id;

  RETURN QUERY SELECT true, null::text, v_new_biz_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.consume_invitation(text, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.create_business_via_invite(text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_invitation(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_business_via_invite(text, text, uuid) TO authenticated;
