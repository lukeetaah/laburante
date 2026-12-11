-- LABURANTE — Favoritos privados y referencias públicas de tarjetas para búsqueda.
-- Aditiva y segura: no expone configuraciones de tarjetas ni favoritos ajenos.

BEGIN;

CREATE TABLE IF NOT EXISTS public.profile_favorites (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  PRIMARY KEY (user_id, profile_id)
);

ALTER TABLE public.profile_favorites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.profile_favorites FROM PUBLIC, anon;
GRANT SELECT, INSERT, DELETE ON public.profile_favorites TO authenticated;

DROP POLICY IF EXISTS "Users manage own profile favorites" ON public.profile_favorites;
CREATE POLICY "Users manage own profile favorites"
  ON public.profile_favorites
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_profile_favorites_user_created
  ON public.profile_favorites (user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.get_public_digital_card_keys(p_profile_ids UUID[])
RETURNS TABLE (profile_id UUID, card_key TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_profile_ids IS NULL OR pg_catalog.array_length(p_profile_ids, 1) IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT pc.profile_id, pc.card_key
  FROM public.profile_cards pc
  JOIN public.profiles p ON p.id = pc.profile_id
  WHERE pc.profile_id = ANY(p_profile_ids[1:200])
    AND p.status = 'activo'
    AND COALESCE(p.intent, 'ofrecer') IS DISTINCT FROM 'buscar'
    AND COALESCE(pc.config->'enabled', 'true'::jsonb) IS DISTINCT FROM 'false'::jsonb
    AND pg_catalog.btrim(pc.card_key) <> '';
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_digital_card_keys(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_digital_card_keys(UUID[]) TO anon, authenticated;

COMMIT;
