-- ==============================================================================
-- LABURANTE — Migración: Lectura administrativa de profile_cards
-- Permite al panel administrativo consultar el estado real de las tarjetas
-- digitales de todos los perfiles bajo RLS (sin alterar permisos de usuarios).
-- ==============================================================================

BEGIN;

DROP POLICY IF EXISTS "Admins can read all digital card configs" ON public.profile_cards;
CREATE POLICY "Admins can read all digital card configs"
  ON public.profile_cards
  FOR SELECT
  TO authenticated
  USING (COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin');

COMMIT;
