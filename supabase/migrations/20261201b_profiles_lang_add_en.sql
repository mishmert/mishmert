-- Applied to production 2026-12-01 via Supabase MCP (migration profiles_lang_add_en).
-- UI languages: Hebrew (default), English, Russian.
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_lang_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_lang_check CHECK (lang IN ('he', 'en', 'ru'));
