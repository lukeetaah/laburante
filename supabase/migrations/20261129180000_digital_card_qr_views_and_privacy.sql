-- ==============================================================================
-- LABURANTE — Migración aditiva:
-- 1. Corrección de get_public_digital_card():
--    - Rechaza perfiles inactivos, cuentas de solo búsqueda (intent = 'buscar')
--      y tarjetas deshabilitadas (config.enabled = false).
--    - Permite contacto directo a visitantes anónimos únicamente cuando el campo
--      está habilitado en config Y contact_methods.is_public = true.
-- 2. RPC por lote get_public_digital_card_keys(UUID[]):
--    - Devuelve únicamente (profile_id, card_key) para tarjetas públicas activas.
-- 3. Estadísticas agregadas de visualizaciones:
--    - Tablas profile_card_daily_views y profile_card_view_dedupe con RLS estricta
--      (sin acceso directo para anon/authenticated; sin IP, UA ni PII).
--    - RPC interna service_role-only record_digital_card_view_internal().
--    - RPC get_my_digital_card_stats() derivada exclusivamente de auth.uid().
--    - RPC get_admin_digital_card_stats() con verificación app_metadata.role = 'admin'.
-- ==============================================================================

BEGIN;

-- 1. Endurecimiento y ajuste de privacidad en get_public_digital_card
CREATE OR REPLACE FUNCTION public.get_public_digital_card(p_identifier TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_profile RECORD;
    v_config JSONB;
    v_result JSONB;
    v_contacts JSONB := '[]'::jsonb;
    v_services JSONB := '[]'::jsonb;
    v_skills JSONB := '[]'::jsonb;
    v_languages JSONB := '[]'::jsonb;
    v_clean_identifier TEXT;
    v_has_contacts BOOLEAN := false;
BEGIN
    IF p_identifier IS NULL OR pg_catalog.btrim(p_identifier) = '' THEN
        RETURN NULL;
    END IF;

    v_clean_identifier := pg_catalog.lower(pg_catalog.btrim(p_identifier));
    IF pg_catalog.length(v_clean_identifier) > 120 THEN
        RETURN NULL;
    END IF;

    -- 1. Búsqueda exacta prioritaria por identificador permanente canónico (card_key)
    SELECT
        p.id,
        p.name,
        p.slug,
        p.photo_url,
        p.bio,
        p.provincia,
        p.localidad,
        p.zona_trabajo,
        p.disponibilidad,
        p.modalidad,
        p.hybrid_presencial_pct,
        p.hybrid_remoto_pct,
        p.status,
        p.intent,
        p.whatsapp_verified,
        pc.card_key,
        pc.config
    INTO v_profile
    FROM public.profile_cards pc
    JOIN public.profiles p ON p.id = pc.profile_id
    WHERE pc.card_key = v_clean_identifier
    LIMIT 1;

    -- 2. Segunda búsqueda independiente para compatibilidad con slugs
    IF v_profile.id IS NULL THEN
        SELECT
            p.id,
            p.name,
            p.slug,
            p.photo_url,
            p.bio,
            p.provincia,
            p.localidad,
            p.zona_trabajo,
            p.disponibilidad,
            p.modalidad,
            p.hybrid_presencial_pct,
            p.hybrid_remoto_pct,
            p.status,
            p.intent,
            p.whatsapp_verified,
            pc.card_key,
            pc.config
        INTO v_profile
        FROM public.profiles p
        JOIN public.profile_cards pc ON pc.profile_id = p.id
        WHERE pg_catalog.lower(p.slug) = v_clean_identifier
        LIMIT 1;
    END IF;

    -- Rechazar tarjetas inexistentes, perfiles inactivos o cuentas exclusivamente de búsqueda
    IF v_profile.id IS NULL
       OR v_profile.status IS DISTINCT FROM 'activo'
       OR COALESCE(v_profile.intent, 'ofrecer') = 'buscar' THEN
        RETURN NULL;
    END IF;

    v_config := COALESCE(v_profile.config, '{}'::jsonb);

    -- Rechazar tarjetas deshabilitadas explícitamente
    IF v_config->'enabled' = 'false'::jsonb THEN
        RETURN NULL;
    END IF;

    -- Contactos públicos: únicamente si están habilitados en la tarjeta Y son públicos en contact_methods
    SELECT COALESCE(
        pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'type', c.type,
            'value', c.value
        )),
        '[]'::jsonb
    )
    INTO v_contacts
    FROM public.contact_methods c
    WHERE c.profile_id = v_profile.id
      AND c.is_public = true
      AND (
          (c.type = 'whatsapp' AND v_config->'show_whatsapp' = 'true'::jsonb)
          OR (c.type = 'telefono' AND v_config->'show_phone' = 'true'::jsonb)
          OR (c.type = 'email' AND v_config->'show_email' = 'true'::jsonb)
          OR (c.type = 'web' AND v_config->'show_web' = 'true'::jsonb)
          OR (c.type = 'instagram' AND v_config->'show_instagram' = 'true'::jsonb)
          OR (c.type = 'linkedin' AND v_config->'show_linkedin' = 'true'::jsonb)
          OR (c.type = 'portfolio' AND v_config->'show_portfolio' = 'true'::jsonb)
      );

    v_has_contacts := pg_catalog.jsonb_array_length(v_contacts) > 0;

    -- Habilidades autorizadas explícitamente
    IF v_config->'show_skills' = 'true'::jsonb THEN
        SELECT COALESCE(pg_catalog.jsonb_agg(s.name), '[]'::jsonb)
        INTO v_skills
        FROM public.skills s
        WHERE s.profile_id = v_profile.id;
    END IF;

    -- Servicios autorizados explícitamente
    IF v_config->'show_services' = 'true'::jsonb THEN
        SELECT COALESCE(
            pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                'title', s.title,
                'description', s.description,
                'precio_orientativo', s.precio_orientativo
            )),
            '[]'::jsonb
        )
        INTO v_services
        FROM public.services s
        WHERE s.profile_id = v_profile.id;
    END IF;

    -- Idiomas autorizados explícitamente
    IF v_config->'show_languages' = 'true'::jsonb THEN
        SELECT COALESCE(
            pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                'language', l.language,
                'level', l.level
            )),
            '[]'::jsonb
        )
        INTO v_languages
        FROM public.profile_languages l
        WHERE l.profile_id = v_profile.id
          AND l.is_public = true;
    END IF;

    v_result := pg_catalog.jsonb_build_object(
        'card_key', v_profile.card_key,
        'slug', v_profile.slug,
        'name', v_profile.name,
        'photo_url', CASE WHEN v_config->'show_photo' = 'true'::jsonb THEN v_profile.photo_url ELSE NULL END,
        'bio', CASE WHEN v_config->'show_bio' = 'true'::jsonb THEN v_profile.bio ELSE NULL END,
        'provincia', CASE WHEN v_config->'show_location' = 'true'::jsonb THEN v_profile.provincia ELSE NULL END,
        'localidad', CASE WHEN v_config->'show_location' = 'true'::jsonb THEN v_profile.localidad ELSE NULL END,
        'zona_trabajo', CASE WHEN v_config->'show_zona_trabajo' = 'true'::jsonb THEN v_profile.zona_trabajo ELSE NULL END,
        'disponibilidad', CASE WHEN v_config->'show_availability' = 'true'::jsonb THEN v_profile.disponibilidad ELSE NULL END,
        'modalidad', CASE WHEN v_config->'show_modality' = 'true'::jsonb THEN v_profile.modalidad ELSE NULL END,
        'hybrid_presencial_pct', CASE WHEN v_config->'show_modality' = 'true'::jsonb THEN v_profile.hybrid_presencial_pct ELSE NULL END,
        'hybrid_remoto_pct', CASE WHEN v_config->'show_modality' = 'true'::jsonb THEN v_profile.hybrid_remoto_pct ELSE NULL END,
        'whatsapp_verified', CASE WHEN v_config->'show_verified_badge' = 'true'::jsonb THEN COALESCE(v_profile.whatsapp_verified, false) ELSE false END,
        'skills', v_skills,
        'services', v_services,
        'languages', v_languages,
        'contacts', v_contacts,
        'contacts_locked', false,
        'has_contacts', v_has_contacts,
        'headline', CASE WHEN v_config->'show_headline' = 'true'::jsonb AND pg_catalog.jsonb_typeof(v_config->'custom_headline') = 'string' THEN v_config->>'custom_headline' ELSE NULL END
    );

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_digital_card(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_digital_card(TEXT) TO anon, authenticated;

-- 2. RPC por lote para hidratar tarjetas públicas disponibles en resultados de búsqueda
-- Devuelve únicamente (profile_id, card_key) sin exponer config, contactos ni datos privados.
CREATE OR REPLACE FUNCTION public.get_public_digital_card_keys(p_profile_ids UUID[])
RETURNS TABLE (
    profile_id UUID,
    card_key TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF p_profile_ids IS NULL OR pg_catalog.array_length(p_profile_ids, 1) IS NULL THEN
        RETURN;
    END IF;

    RETURN QUERY
    SELECT
        pc.profile_id,
        pc.card_key
    FROM public.profile_cards pc
    JOIN public.profiles p ON p.id = pc.profile_id
    WHERE pc.profile_id = ANY(p_profile_ids[1:200])
      AND p.status = 'activo'
      AND COALESCE(p.intent, 'ofrecer') IS DISTINCT FROM 'buscar'
      AND COALESCE(pc.config->'enabled', 'true'::jsonb) IS DISTINCT FROM 'false'::jsonb
      AND pc.card_key IS NOT NULL
      AND pg_catalog.btrim(pc.card_key) <> '';
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_digital_card_keys(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_digital_card_keys(UUID[]) TO anon, authenticated;

-- 3. Tablas agregadas para visualizaciones de tarjetas digitales (sin PII ni historial de visitantes)
CREATE TABLE IF NOT EXISTS public.profile_card_daily_views (
    profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    view_date DATE NOT NULL,
    views_count INTEGER NOT NULL DEFAULT 0 CHECK (views_count >= 0),
    PRIMARY KEY (profile_id, view_date)
);

ALTER TABLE public.profile_card_daily_views ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.profile_card_daily_views FROM PUBLIC;
REVOKE ALL ON public.profile_card_daily_views FROM anon;
REVOKE ALL ON public.profile_card_daily_views FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profile_card_daily_views TO service_role;

CREATE TABLE IF NOT EXISTS public.profile_card_view_dedupe (
    dedupe_hash TEXT PRIMARY KEY,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_profile_card_view_dedupe_expires_at
    ON public.profile_card_view_dedupe (expires_at);

ALTER TABLE public.profile_card_view_dedupe ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.profile_card_view_dedupe FROM PUBLIC;
REVOKE ALL ON public.profile_card_view_dedupe FROM anon;
REVOKE ALL ON public.profile_card_view_dedupe FROM authenticated;
GRANT SELECT, INSERT, DELETE ON public.profile_card_view_dedupe TO service_role;

-- 4. RPC interna controlada (exclusiva service_role) para registrar una visualización deduplicada
CREATE OR REPLACE FUNCTION public.record_digital_card_view_internal(
    p_profile_id UUID,
    p_dedupe_hash TEXT,
    p_ttl_hours INTEGER DEFAULT 6
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_today DATE := (pg_catalog.now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
    v_ttl INTEGER := GREATEST(1, LEAST(COALESCE(p_ttl_hours, 6), 48));
    v_inserted INTEGER := 0;
BEGIN
    IF p_profile_id IS NULL OR p_dedupe_hash IS NULL OR pg_catalog.btrim(p_dedupe_hash) = '' THEN
        RETURN false;
    END IF;

    -- Limpieza oportunista acotada de claves de deduplicación expiradas (máx. 100 por lote)
    IF pg_catalog.random() < 0.05 THEN
        DELETE FROM public.profile_card_view_dedupe
        WHERE dedupe_hash IN (
            SELECT d.dedupe_hash
            FROM public.profile_card_view_dedupe d
            WHERE d.expires_at < pg_catalog.now()
            ORDER BY d.expires_at ASC
            LIMIT 100
        );
    END IF;

    INSERT INTO public.profile_card_view_dedupe (dedupe_hash, expires_at)
    VALUES (p_dedupe_hash, pg_catalog.now() + pg_catalog.make_interval(hours => v_ttl))
    ON CONFLICT (dedupe_hash) DO NOTHING;

    GET DIAGNOSTICS v_inserted = ROW_COUNT;

    IF v_inserted = 0 THEN
        RETURN false;
    END IF;

    INSERT INTO public.profile_card_daily_views (profile_id, view_date, views_count)
    VALUES (p_profile_id, v_today, 1)
    ON CONFLICT (profile_id, view_date)
    DO UPDATE SET views_count = public.profile_card_daily_views.views_count + 1;

    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.record_digital_card_view_internal(UUID, TEXT, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_digital_card_view_internal(UUID, TEXT, INTEGER) FROM anon;
REVOKE ALL ON FUNCTION public.record_digital_card_view_internal(UUID, TEXT, INTEGER) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.record_digital_card_view_internal(UUID, TEXT, INTEGER) TO service_role;

-- 5. RPC para que el trabajador consulte sus propias visualizaciones (identidad desde auth.uid())
CREATE OR REPLACE FUNCTION public.get_my_digital_card_stats()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_today DATE := (pg_catalog.now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
    v_total BIGINT := 0;
    v_last_30 BIGINT := 0;
    v_last_7 BIGINT := 0;
    v_daily JSONB := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthorized';
    END IF;

    SELECT
        COALESCE(pg_catalog.sum(v.views_count), 0),
        COALESCE(pg_catalog.sum(v.views_count) FILTER (WHERE v.view_date >= v_today - 29), 0),
        COALESCE(pg_catalog.sum(v.views_count) FILTER (WHERE v.view_date >= v_today - 6), 0)
    INTO v_total, v_last_30, v_last_7
    FROM public.profile_card_daily_views v
    WHERE v.profile_id = v_uid;

    SELECT COALESCE(
        pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
                'date', v.view_date::text,
                'views', v.views_count
            )
            ORDER BY v.view_date ASC
        ),
        '[]'::jsonb
    )
    INTO v_daily
    FROM public.profile_card_daily_views v
    WHERE v.profile_id = v_uid
      AND v.view_date >= v_today - 13;

    RETURN pg_catalog.jsonb_build_object(
        'total_views', v_total,
        'views_last_30_days', v_last_30,
        'views_last_7_days', v_last_7,
        'daily', v_daily
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_digital_card_stats() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_my_digital_card_stats() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_my_digital_card_stats() TO authenticated;

-- 6. RPC administrativa para consultar visualizaciones agregadas (solo app_metadata.role = 'admin')
CREATE OR REPLACE FUNCTION public.get_admin_digital_card_stats(p_limit INTEGER DEFAULT 10)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_today DATE := (pg_catalog.now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
    v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 10), 50));
    v_total BIGINT := 0;
    v_last_30 BIGINT := 0;
    v_cards_with_views INTEGER := 0;
    v_top_profiles JSONB := '[]'::jsonb;
    v_by_profile JSONB := '[]'::jsonb;
BEGIN
    IF COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') IS DISTINCT FROM 'admin' THEN
        RAISE EXCEPTION 'unauthorized_admin_access';
    END IF;

    SELECT
        COALESCE(pg_catalog.sum(v.views_count), 0),
        COALESCE(pg_catalog.sum(v.views_count) FILTER (WHERE v.view_date >= v_today - 29), 0),
        pg_catalog.count(DISTINCT v.profile_id)::integer
    INTO v_total, v_last_30, v_cards_with_views
    FROM public.profile_card_daily_views v;

    SELECT COALESCE(
        pg_catalog.jsonb_agg(t),
        '[]'::jsonb
    )
    INTO v_top_profiles
    FROM (
        SELECT
            v.profile_id,
            p.name,
            p.slug,
            pc.card_key,
            pg_catalog.sum(v.views_count)::bigint AS total_views,
            COALESCE(pg_catalog.sum(v.views_count) FILTER (WHERE v.view_date >= v_today - 29), 0)::bigint AS views_last_30_days
        FROM public.profile_card_daily_views v
        JOIN public.profiles p ON p.id = v.profile_id
        LEFT JOIN public.profile_cards pc ON pc.profile_id = v.profile_id
        GROUP BY v.profile_id, p.name, p.slug, pc.card_key
        ORDER BY total_views DESC, views_last_30_days DESC
        LIMIT v_limit
    ) t;

    SELECT COALESCE(
        pg_catalog.jsonb_agg(b),
        '[]'::jsonb
    )
    INTO v_by_profile
    FROM (
        SELECT
            v.profile_id,
            pg_catalog.sum(v.views_count)::bigint AS total_views,
            COALESCE(pg_catalog.sum(v.views_count) FILTER (WHERE v.view_date >= v_today - 29), 0)::bigint AS views_last_30_days
        FROM public.profile_card_daily_views v
        GROUP BY v.profile_id
    ) b;

    RETURN pg_catalog.jsonb_build_object(
        'total_views', v_total,
        'views_last_30_days', v_last_30,
        'cards_with_views', v_cards_with_views,
        'top_profiles', v_top_profiles,
        'by_profile', v_by_profile
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_digital_card_stats(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_admin_digital_card_stats(INTEGER) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_admin_digital_card_stats(INTEGER) TO authenticated;

COMMIT;
NOTIFY pgrst, 'reload schema';
