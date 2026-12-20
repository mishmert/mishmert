-- Fix the mid-week "your schedule changed" notifications (2026-12-20 incident).
--
-- 1) pg_net's default timeout is 5 s. rapid-action cold-boots and sends emails
--    + push before answering, which took ~6.7 s, so the request was marked
--    timed out although the function finished with 200 and the emails went out.
--    All calls now wait up to 30 s.
-- 2) The retry branch read sched.last_notified_snapshot, but the step-1 query
--    did not select that column, so every retry failed with
--    'record "sched" has no field "last_notified_snapshot"' until the 60-minute
--    give-up sent the managers a false "notification failed" alert.

CREATE OR REPLACE FUNCTION public.flush_schedule_change_notifications(p_quiet_minutes integer DEFAULT 10)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  sched RECORD;
  cur_snap jsonb;
  biz_name text;
  rsp_status int;
  new_req_id bigint;
  cron_headers jsonb := public._internal_cron_headers();
BEGIN
  -- Step 1: resolve in-flight notifications.
  FOR sched IN
    SELECT id, business_id, week_start, last_notified_snapshot,
           pending_notification_request_id, pending_notification_snapshot,
           pending_notification_sent_at, pending_notification_attempts
      FROM public.schedules
     WHERE pending_notification_request_id IS NOT NULL
  LOOP
    SELECT status_code INTO rsp_status
      FROM net._http_response
     WHERE id = sched.pending_notification_request_id;

    IF rsp_status IS NOT NULL AND rsp_status >= 200 AND rsp_status < 300 THEN
      UPDATE public.schedules
         SET last_notified_snapshot = pending_notification_snapshot,
             last_notified_at = now(),
             pending_notification_request_id = NULL,
             pending_notification_snapshot = NULL,
             pending_notification_sent_at = NULL,
             pending_notification_attempts = 0
       WHERE id = sched.id;

    ELSIF (rsp_status IS NOT NULL AND (rsp_status < 200 OR rsp_status >= 300))
          OR (rsp_status IS NULL AND sched.pending_notification_sent_at < now() - interval '5 minutes')
    THEN
      IF sched.pending_notification_attempts >= 3
         OR sched.pending_notification_sent_at < now() - interval '60 minutes'
      THEN
        BEGIN
          INSERT INTO public.push_debug_log(message)
          VALUES ('mid-week flush gave up for schedule '||sched.id
                  ||' attempts='||sched.pending_notification_attempts
                  ||' last_status='||COALESCE(rsp_status::text,'none'));
        EXCEPTION WHEN OTHERS THEN NULL; END;

        SELECT name INTO biz_name FROM public.businesses WHERE id = sched.business_id;
        PERFORM net.http_post(
          url     := 'https://zszlqoisokjgvplrcbic.supabase.co/functions/v1/rapid-action',
          headers := cron_headers,
          body    := jsonb_build_object(
            'type', 'change_notification_failed_admin_alert',
            'to',   jsonb_build_array(),
            'data', jsonb_build_object(
              'business_id',   sched.business_id,
              'business_name', biz_name,
              'week_start',    sched.week_start,
              'attempts',      sched.pending_notification_attempts,
              'last_status',   rsp_status
            )
          ),
          timeout_milliseconds := 30000
        );

        UPDATE public.schedules
           SET last_notified_snapshot = pending_notification_snapshot,
               last_notified_at = now(),
               pending_notification_request_id = NULL,
               pending_notification_snapshot = NULL,
               pending_notification_sent_at = NULL,
               pending_notification_attempts = 0
         WHERE id = sched.id;
      ELSE
        SELECT name INTO biz_name FROM public.businesses WHERE id = sched.business_id;
        SELECT net.http_post(
          url     := 'https://zszlqoisokjgvplrcbic.supabase.co/functions/v1/rapid-action',
          headers := cron_headers,
          body    := jsonb_build_object(
            'type', 'assignment_changes_summary',
            'to',   jsonb_build_array(),
            'data', jsonb_build_object(
              'schedule_id',  sched.id,
              'business_id',  sched.business_id,
              'business_name', biz_name,
              'week_start',   sched.week_start,
              'old_snapshot', COALESCE(sched.last_notified_snapshot, '[]'::jsonb),
              'new_snapshot', sched.pending_notification_snapshot
            )
          ),
          timeout_milliseconds := 30000
        ) INTO new_req_id;

        UPDATE public.schedules
           SET pending_notification_request_id = new_req_id,
               pending_notification_sent_at = now(),
               pending_notification_attempts = sched.pending_notification_attempts + 1
         WHERE id = sched.id;
      END IF;
    END IF;
  END LOOP;

  -- Step 2: dispatch new notifications.
  FOR sched IN
    SELECT id, business_id, week_start, last_notified_snapshot
      FROM public.schedules
     WHERE published = true
       AND COALESCE(publish_type,'final') = 'final'
       AND last_modified_at IS NOT NULL
       AND last_modified_at > COALESCE(last_notified_at, 'epoch'::timestamptz)
       AND last_modified_at < now() - (p_quiet_minutes || ' minutes')::interval
       AND pending_notification_request_id IS NULL
  LOOP
    cur_snap := public.snapshot_schedule_assignments(sched.id);

    IF sched.last_notified_snapshot IS NULL THEN
      UPDATE public.schedules
         SET last_notified_at = now(),
             last_notified_snapshot = cur_snap
       WHERE id = sched.id;
      CONTINUE;
    END IF;

    IF cur_snap::text = sched.last_notified_snapshot::text THEN
      UPDATE public.schedules
         SET last_notified_at = now(),
             last_notified_snapshot = cur_snap
       WHERE id = sched.id;
      CONTINUE;
    END IF;

    SELECT name INTO biz_name FROM public.businesses WHERE id = sched.business_id;

    SELECT net.http_post(
      url     := 'https://zszlqoisokjgvplrcbic.supabase.co/functions/v1/rapid-action',
      headers := cron_headers,
      body    := jsonb_build_object(
        'type', 'assignment_changes_summary',
        'to',   jsonb_build_array(),
        'data', jsonb_build_object(
          'schedule_id',  sched.id,
          'business_id',  sched.business_id,
          'business_name', biz_name,
          'week_start',   sched.week_start,
          'old_snapshot', sched.last_notified_snapshot,
          'new_snapshot', cur_snap
        )
      ),
      timeout_milliseconds := 30000
    ) INTO new_req_id;

    UPDATE public.schedules
       SET pending_notification_request_id = new_req_id,
           pending_notification_snapshot = cur_snap,
           pending_notification_sent_at = now(),
           pending_notification_attempts = 1
     WHERE id = sched.id;
  END LOOP;
END;
$function$;
