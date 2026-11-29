import { adminCorsHeaders, adminJsonResponse, verifyAdminSession } from '../_shared/admin-auth.ts'

function cors(request: Request) {
  return {
    ...adminCorsHeaders(request),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-region, baggage, traceparent, tracestate, sentry-trace',
    'Cache-Control': 'no-store, max-age=0',
  }
}

function response(request: Request, body: Record<string, unknown>, status = 200) {
  return adminJsonResponse(request, body, status)
}

Deno.serve(async (request) => {
  let stage = 'request'
  let authorized = false
  try {
    if (request.method === 'OPTIONS') return new Response('ok', { headers: cors(request) })
    if (request.method !== 'POST') return response(request, { error: 'method_not_allowed' }, 405)

    stage = 'authentication'
    const ctx = await verifyAdminSession(request)
    if (!ctx.ok) return response(request, { error: ctx.error }, ctx.status)
    authorized = true

    stage = 'body_validation'
    let body: { profile_ids?: unknown } = {}
    try {
      body = await request.json()
    } catch {
      return response(request, { error: 'invalid_json' }, 400)
    }
    const profileIds = Array.isArray(body.profile_ids) ? body.profile_ids : []
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    if (profileIds.length > 10000 || profileIds.some((value) => typeof value !== 'string' || !uuidPattern.test(value))) {
      return response(request, { error: 'invalid_profile_ids' }, 400)
    }
    if (profileIds.length === 0) return response(request, { status: 'ok', users: [], total: 0 })

    stage = 'rpc_query'
    const admin = ctx.adminClient
    const { data: activityRows, error: activityError } = await admin.rpc('admin_get_last_sign_in_at', { target_user_ids: profileIds })
    if (activityError) return response(request, { error: 'auth_users_unavailable', diagnostic_code: 'RPC_QUERY_FAILED' }, 502)
    if (!Array.isArray(activityRows)) return response(request, { error: 'auth_users_unavailable', diagnostic_code: 'INVALID_ACTIVITY_RESPONSE' }, 502)

    stage = 'response_validation'
    const activityById = new Map(activityRows.map((row: any) => [row.user_id, row.last_sign_in_at]))
    const users = profileIds.map((id) => {
      const rawLastSignIn = activityById.get(id) ?? null
      const validLastSignIn = typeof rawLastSignIn === 'string' && Number.isFinite(Date.parse(rawLastSignIn))
      return {
        id,
        last_sign_in_at: validLastSignIn ? rawLastSignIn : null,
        last_sign_in_status: !activityById.has(id)
          ? 'user_not_found'
          : rawLastSignIn === null
            ? 'never'
            : validLastSignIn
              ? 'available'
              : 'invalid_response',
      }
    })
    stage = 'serialization'
    return response(request, { status: 'ok', users, total: users.length })
  } catch {
    if (!authorized) return response(request, { error: 'internal_error' }, 500)
    if (stage === 'rpc_query') return response(request, { error: 'auth_users_unavailable', diagnostic_code: 'RPC_QUERY_FAILED' }, 502)
    if (stage === 'response_validation') return response(request, { error: 'auth_users_unavailable', diagnostic_code: 'INVALID_ACTIVITY_RESPONSE' }, 502)
    if (stage === 'serialization') return response(request, { error: 'internal_error', diagnostic_code: 'SERIALIZATION_FAILED' }, 500)
    return response(request, { error: 'internal_error', diagnostic_code: 'INTERNAL_ACTIVITY_ERROR' }, 500)
  }
})

