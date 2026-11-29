import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import {
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY,
  adminCorsHeaders,
  adminJsonResponse,
} from '../_shared/admin-auth.ts'
import {
  EphemeralBurstRateLimiter,
  hmacSha256Hex,
  isAutomatedRequestHeaders,
  normalizeViewerToken,
  resolveEphemeralDedupeSeed,
} from './guard.ts'

const burstLimiter = new EphemeralBurstRateLimiter({
  maxRequestsPerWindow: 25,
  maxDistinctTokensPerWindow: 8,
  windowMs: 60_000,
  maxEntries: 2000,
})

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: adminCorsHeaders(request) })
  }

  if (request.method !== 'POST') {
    return adminJsonResponse(request, { error: 'method_not_allowed' }, 405)
  }

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    return adminJsonResponse(request, { error: 'server_configuration_error' }, 503)
  }

  if (isAutomatedRequestHeaders(request.headers)) {
    return adminJsonResponse(request, { recorded: false, reason: 'bot_excluded' }, 200)
  }

  let body: { identifier?: unknown; viewer_token?: unknown }
  try {
    body = await request.json()
  } catch {
    return adminJsonResponse(request, { error: 'invalid_json' }, 400)
  }

  const rawIdentifier = typeof body?.identifier === 'string' ? body.identifier.trim().toLowerCase() : ''
  if (!rawIdentifier || rawIdentifier.length > 120) {
    return adminJsonResponse(request, { error: 'invalid_identifier' }, 400)
  }

  const { seed: dedupeSeed, ip } = resolveEphemeralDedupeSeed(request.headers, body?.viewer_token)
  if (!dedupeSeed) {
    return adminJsonResponse(request, { recorded: false, reason: 'missing_client_context' }, 400)
  }

  const validToken = normalizeViewerToken(body?.viewer_token)
  const rateLimitKey = await hmacSha256Hex(
    SUPABASE_SERVICE_ROLE_KEY,
    `ratelimit:${ip || dedupeSeed}`
  )
  const rateCheck = burstLimiter.check(rateLimitKey, validToken)
  if (!rateCheck.allowed) {
    return adminJsonResponse(request, { recorded: false, error: 'rate_limit_exceeded' }, 429)
  }

  const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  // 1. Resolver tarjeta y perfil activo a partir del identificador público (nunca profile_id del cliente)
  let profileId: string | null = null
  let cardConfig: Record<string, unknown> | null = null

  const { data: cardByKey } = await adminClient
    .from('profile_cards')
    .select('profile_id, config')
    .eq('card_key', rawIdentifier)
    .maybeSingle()

  if (cardByKey?.profile_id) {
    profileId = cardByKey.profile_id
    cardConfig = (cardByKey.config as Record<string, unknown>) || {}
  } else {
    const { data: profileBySlug } = await adminClient
      .from('profiles')
      .select('id')
      .ilike('slug', rawIdentifier)
      .maybeSingle()

    if (profileBySlug?.id) {
      const { data: cardByProfile } = await adminClient
        .from('profile_cards')
        .select('profile_id, config')
        .eq('profile_id', profileBySlug.id)
        .maybeSingle()

      if (cardByProfile?.profile_id) {
        profileId = cardByProfile.profile_id
        cardConfig = (cardByProfile.config as Record<string, unknown>) || {}
      }
    }
  }

  if (!profileId || cardConfig?.enabled === false) {
    return adminJsonResponse(request, { recorded: false, reason: 'card_unavailable' }, 200)
  }

  const { data: profileRow } = await adminClient
    .from('profiles')
    .select('id, status, intent')
    .eq('id', profileId)
    .maybeSingle()

  if (!profileRow || profileRow.status !== 'activo' || profileRow.intent === 'buscar') {
    return adminJsonResponse(request, { recorded: false, reason: 'card_unavailable' }, 200)
  }

  // 2. Excluir propietario y administradores si envían sesión autenticada
  const authorization = request.headers.get('Authorization') || ''
  if (authorization.startsWith('Bearer ')) {
    const token = authorization.replace(/^Bearer\s+/i, '').trim()
    if (token && token !== SUPABASE_ANON_KEY) {
      const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        global: { headers: { Authorization: authorization } },
        auth: { persistSession: false, autoRefreshToken: false },
      })
      const { data: authData } = await userClient.auth.getUser()
      const user = authData?.user
      if (user) {
        if (user.id === profileRow.id) {
          return adminJsonResponse(request, { recorded: false, reason: 'owner_excluded' }, 200)
        }
        const role = (user.app_metadata as Record<string, unknown> | undefined)?.role
        if (role === 'admin') {
          return adminJsonResponse(request, { recorded: false, reason: 'admin_excluded' }, 200)
        }
      }
    }
  }

  // 3. Deduplicación efímera con HMAC-SHA256 usando secreto del servidor (ventana de 6 horas)
  const bucket = Math.floor(Date.now() / (6 * 60 * 60 * 1000))
  const dedupeHash = await hmacSha256Hex(
    SUPABASE_SERVICE_ROLE_KEY,
    `dedupe:${profileRow.id}:${bucket}:${dedupeSeed}`
  )

  const { data: recorded, error: recordError } = await adminClient.rpc('record_digital_card_view_internal', {
    p_profile_id: profileRow.id,
    p_dedupe_hash: dedupeHash,
    p_ttl_hours: 6,
  })

  if (recordError) {
    return adminJsonResponse(request, { error: 'record_failed' }, 500)
  }

  return adminJsonResponse(request, { recorded: Boolean(recorded) }, 200)
})
