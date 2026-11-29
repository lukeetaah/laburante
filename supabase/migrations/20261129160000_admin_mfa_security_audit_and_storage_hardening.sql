-- ==============================================================================
-- LABURANTE — Fase 2: MFA obligatorio para Admin (AAL2), Auditoría de Accesos,
--             Códigos de Recuperación y Hardening de Storage
--
-- IMPORTANTE: Esta migración es idempotente y NO modifica datos de usuarios.
-- Transición segura:
--   - Si una cuenta admin todavía NO tiene factores MFA verificados en
--     auth.mfa_factors, `is_admin_with_mfa()` permite acceso temporal para que
--     pueda inscribir su primer factor TOTP sin bloquearse.
--   - En cuanto la cuenta admin verifica al menos 1 factor TOTP, exige
--     obligatoriamente `aal = 'aal2'` en el JWT para toda operación admin.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Helper central de autorización Admin + AAL2
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin_with_mfa()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT := COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '');
  v_aal TEXT := COALESCE(auth.jwt() ->> 'aal', 'aal1');
  v_has_verified_mfa BOOLEAN := false;
BEGIN
  IF v_uid IS NULL OR v_role <> 'admin' THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM auth.mfa_factors f
     WHERE f.user_id = v_uid
       AND f.status = 'verified'
  ) INTO v_has_verified_mfa;

  IF v_has_verified_mfa THEN
    RETURN v_aal = 'aal2';
  END IF;

  -- Fase de transición segura: aún no inscribió un factor TOTP.
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.is_admin_with_mfa() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin_with_mfa() TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. Tabla inmutable de eventos de seguridad administrativa
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_security_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id UUID NOT NULL,
  event_type TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('success', 'failure')),
  session_id TEXT,
  aal_level TEXT,
  ip_address TEXT,
  user_agent TEXT,
  device_hash TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_security_events_created_at
  ON public.admin_security_events (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_security_events_user_session
  ON public.admin_security_events (admin_user_id, session_id, device_hash);

ALTER TABLE public.admin_security_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.admin_security_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.admin_security_events TO authenticated;
GRANT INSERT, SELECT ON TABLE public.admin_security_events TO service_role;

DROP POLICY IF EXISTS "Admins read security events with MFA" ON public.admin_security_events;
CREATE POLICY "Admins read security events with MFA"
  ON public.admin_security_events
  FOR SELECT
  TO authenticated
  USING (public.is_admin_with_mfa());

CREATE OR REPLACE FUNCTION public.prevent_admin_security_events_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'admin_security_events_immutable';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_admin_security_events_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_admin_security_events_mutation ON public.admin_security_events;
CREATE TRIGGER trg_prevent_admin_security_events_mutation
  BEFORE UPDATE OR DELETE ON public.admin_security_events
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_admin_security_events_mutation();

-- ------------------------------------------------------------------------------
-- 3. Códigos de recuperación MFA (solo hashes SHA-256, acceso exclusivo service_role)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_recovery_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id UUID NOT NULL,
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_recovery_codes_user_unused
  ON public.admin_recovery_codes (admin_user_id, used_at)
  WHERE used_at IS NULL;

ALTER TABLE public.admin_recovery_codes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.admin_recovery_codes FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.admin_recovery_codes TO service_role;

DROP POLICY IF EXISTS "Deny client access to admin_recovery_codes" ON public.admin_recovery_codes;
CREATE POLICY "Deny client access to admin_recovery_codes"
  ON public.admin_recovery_codes
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

-- ------------------------------------------------------------------------------
-- 4. Reforzar tablas de auditoría existentes e exigir MFA AAL2 en políticas admin
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.admin_audit_events') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE ON TABLE public.admin_audit_events FROM PUBLIC, anon, authenticated;
    DROP POLICY IF EXISTS "Admins can read audit events" ON public.admin_audit_events;
    DROP POLICY IF EXISTS admin_audit_events_select ON public.admin_audit_events;
    CREATE POLICY "Admins can read audit events with MFA"
      ON public.admin_audit_events
      FOR SELECT
      TO authenticated
      USING (public.is_admin_with_mfa());
  END IF;

  IF to_regclass('public.admin_profile_change_log') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE ON TABLE public.admin_profile_change_log FROM PUBLIC, anon, authenticated;
    DROP POLICY IF EXISTS admin_profile_change_log_select ON public.admin_profile_change_log;
    CREATE POLICY admin_profile_change_log_select
      ON public.admin_profile_change_log
      FOR SELECT
      TO authenticated
      USING (public.is_admin_with_mfa());
  END IF;

  IF to_regclass('public.profile_cards') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Admins can read all digital card configs" ON public.profile_cards;
    CREATE POLICY "Admins can read all digital card configs"
      ON public.profile_cards
      FOR SELECT
      TO authenticated
      USING (public.is_admin_with_mfa());
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 5. Reforzar RPCs administrativas directas con is_admin_with_mfa()
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_cleanup_anonymous_reviews(
  target_profile_id UUID DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  deleted_count INTEGER := 0;
BEGIN
  IF NOT public.is_admin_with_mfa() THEN
    RAISE EXCEPTION 'Solo un administrador verificado con MFA puede realizar esta limpieza';
  END IF;

  IF target_profile_id IS NOT NULL THEN
    DELETE FROM public.recommendations
     WHERE to_profile_id = target_profile_id
       AND from_user_id IS NULL;
  ELSE
    DELETE FROM public.recommendations
     WHERE from_user_id IS NULL;
  END IF;

  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_get_user_email(target_user_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
BEGIN
  IF NOT public.is_admin_with_mfa() THEN
    RAISE EXCEPTION 'Solo un administrador verificado con MFA puede consultar accesos';
  END IF;
  RETURN (SELECT email FROM auth.users WHERE id = target_user_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_company_plan(target_user_id UUID, target_plan TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  target_is_company BOOLEAN;
BEGIN
  IF NOT public.is_admin_with_mfa() THEN
    RAISE EXCEPTION 'Solo un administrador verificado con MFA puede cambiar planes Empresa';
  END IF;
  IF target_plan IS NULL OR target_plan NOT IN ('gratis', 'pago') THEN
    RAISE EXCEPTION 'Plan Empresa inválido';
  END IF;
  SELECT account_type = 'empresa' INTO target_is_company
  FROM public.profiles WHERE id = target_user_id;
  IF COALESCE(target_is_company, false) = false THEN
    RAISE EXCEPTION 'La cuenta indicada no es una Empresa';
  END IF;
  UPDATE public.profiles
     SET company_plan = target_plan, updated_at = NOW()
   WHERE id = target_user_id;
  UPDATE auth.users
     SET raw_user_meta_data = jsonb_set(
       COALESCE(raw_user_meta_data, '{}'::jsonb),
       '{company_plan}', to_jsonb(target_plan), true
     )
   WHERE id = target_user_id;
END;
$$;

-- ------------------------------------------------------------------------------
-- 6. Hardening de Storage: exigir extensiones válidas en nombres de archivo
--    Evita que alguien suba photo-evil.html o resume-evil.svg saltándose React.
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can upload profile photos" ON storage.objects;
DROP POLICY IF EXISTS "Users upload own profile photos" ON storage.objects;
CREATE POLICY "Users can upload profile photos"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'profile-photos'
    AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/photo-[^/]+\.(jpg|jpeg|png|webp)$'
    AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)
  );

DROP POLICY IF EXISTS "Users can update own profile photos" ON storage.objects;
DROP POLICY IF EXISTS "Users update own profile photos" ON storage.objects;
CREATE POLICY "Users can update own profile photos"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'profile-photos'
    AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)
  )
  WITH CHECK (
    bucket_id = 'profile-photos'
    AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/photo-[^/]+\.(jpg|jpeg|png|webp)$'
    AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)
  );

DROP POLICY IF EXISTS "Users upload own profile documents" ON storage.objects;
CREATE POLICY "Users upload own profile documents"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'profile-documents'
    AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/resume-[^/]+\.(pdf|doc|docx|csv|txt)$'
    AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)
  );

DROP POLICY IF EXISTS "Users update own profile documents" ON storage.objects;
CREATE POLICY "Users update own profile documents"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'profile-documents'
    AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)
  )
  WITH CHECK (
    bucket_id = 'profile-documents'
    AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/resume-[^/]+\.(pdf|doc|docx|csv|txt)$'
    AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)
  );

NOTIFY pgrst, 'reload schema';

COMMIT;
