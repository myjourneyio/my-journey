-- AI text edits require approval. The original entitlements migration is unchanged;
-- this moves public.user_ai_settings.writing_style_prefs forward.

UPDATE public.user_ai_settings
SET
  writing_style_prefs = jsonb_set(
    COALESCE(writing_style_prefs, '{}'::jsonb),
    '{confirmApply}',
    'true'::jsonb,
    true
  ),
  updated_at = now();

ALTER TABLE public.user_ai_settings
  ALTER COLUMN writing_style_prefs
  SET DEFAULT '{"wordingMode":"clearer","preserveStyle":true,"confirmApply":true}'::jsonb;
