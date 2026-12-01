-- Applied to production 2026-12-01 via Supabase MCP (migration profiles_lang).
-- Per-user UI language; the employee picks it in Settings (js/i18n.js).
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS lang text NOT NULL DEFAULT 'he';
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_lang_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_lang_check CHECK (lang IN ('he', 'ru'));
-- Verified in a rolled-back transaction: an employee can update their own lang;
-- an invalid value is rejected by the CHECK constraint.
