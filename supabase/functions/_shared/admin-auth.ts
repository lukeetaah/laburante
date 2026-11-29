import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

export const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''
export const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || ''
export const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
export const SITE_URL = Deno.env.get('SITE_URL') || 'https://laburante.ar'

export function isAllowedLaburanteOrigin(origin: string): boolean {
  if (!origin) return false
  if (
    origin === SITE_URL ||
    origin === 'https://laburante.ar' ||
    origin === 'https://www.laburante.ar' ||
    origin === 'http://localhost:5173' ||
    origin === 'http://localhost:3000'
  ) {
    return true
  }
  return /^https:\/\/laburante(-[a-z0-9-]+)?\.vercel\.app$/i.test(origin)
}

export function adminCorsHeaders(request: Request) {
  const origin = request.headers.get('Origin') || ''
  return {
    'Access-Control-Allow-Origin': isAllowedLaburanteOrigin(origin) ? origin : SITE_URL,
    'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-region, baggage, traceparent, tracestate, sentry-trace',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store, max-age=0',
  }
}

export function adminJsonResponse(request: Request, body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: adminCorsHeaders(request) })
}

export function decodeVerifiedJwtClaims(authorizationHeader: string): { aal: string; sessionId: string | null } {
  try {
    const token = authorizationHeader.replace(/^Bearer\s+/i, '').trim()
    const parts = token.split('.')
    if (parts.length !== 3) return { aal: 'aal1', sessionId: null }
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const payload = JSON.parse(atob(padded)) as Record<string, unknown>
    return {
      aal: typeof payload.aal === 'string' ? payload.aal : 'aal1',
      sessionId: typeof payload.session_id === 'string' ? payload.session_id : null,
    }
  } catch {
    return { aal: 'aal1', sessionId: null }
  }
}

export interface VerifiedAdminContext {
  ok: true
  user: any
  aal: string
  sessionId: string | null
  hasVerifiedMfa: boolean
  verifiedFactorIds: string[]
  adminClient: ReturnType<typeof createClient>
  userClient: ReturnType<typeof createClient>
}

export interface RejectedAdminContext {
  ok: false
  status: number
  error: string
}

export async function verifyAdminSession(
  request: Request,
  options?: { allowAal1WhenEnrolled?: boolean },
): Promise<VerifiedAdminContext | RejectedAdminContext> {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    return { ok: false, status: 503, error: 'server_configuration_error' }
  }

  const authorization = request.headers.get('Authorization') || ''
  if (!authorization.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'unauthorized' }
  }

  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data: authData, error: authError } = await userClient.auth.getUser()
  if (authError || !authData?.user) {
    return { ok: false, status: 401, error: 'unauthorized' }
  }

  const role = (authData.user.app_metadata as Record<string, unknown>)?.role
  if (role !== 'admin') {
    return { ok: false, status: 403, error: 'unauthorized_admin_access' }
  }

  const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { aal, sessionId } = decodeVerifiedJwtClaims(authorization)

  // Consultar factores MFA reales desde Auth Admin API para evitar confiar en el cliente
  const { data: adminUserData } = await adminClient.auth.admin.getUserById(authData.user.id)
  const factors = Array.isArray((adminUserData?.user as any)?.factors)
    ? ((adminUserData?.user as any).factors as Array<{ id: string; status: string }>)
    : Array.isArray((authData.user as any).factors)
      ? ((authData.user as any).factors as Array<{ id: string; status: string }>)
      : []

  const verifiedFactorIds = factors.filter((f) => f.status === 'verified').map((f) => f.id)
  const hasVerifiedMfa = verifiedFactorIds.length > 0

  if (!options?.allowAal1WhenEnrolled && hasVerifiedMfa && aal !== 'aal2') {
    return { ok: false, status: 403, error: 'mfa_aal2_required' }
  }

  return {
    ok: true,
    user: authData.user,
    aal,
    sessionId,
    hasVerifiedMfa,
    verifiedFactorIds,
    adminClient,
    userClient,
  }
}
