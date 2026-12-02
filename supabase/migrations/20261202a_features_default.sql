-- Optional features per business (businesses.enabled_features). Qualifications
-- (כשירות + system tags) is a SOC/control-room need, so new businesses start
-- without it; the owner turns it on in Settings → כללי → תכונות. Existing
-- businesses keep what they have.
ALTER TABLE public.businesses ALTER COLUMN enabled_features
  SET DEFAULT '{"chat": true, "swaps": true, "qualifications": false, "calendar_export": true, "push_notifications": true}'::jsonb;
