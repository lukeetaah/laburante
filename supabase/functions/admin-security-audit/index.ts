import {
  adminCorsHeaders,
  adminJsonResponse,
  SITE_URL,
  verifyAdminSession,
} from '../_shared/admin-auth.ts'

const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') || ''
const ADMIN_FROM_EMAIL = Deno.env.get('RESEND_ADMIN_FROM_EMAIL') || 'LABURANTE Seguridad <admin@laburante.ar>'

const ALLOWED_EVENTS = new Set([
  'login_success',
  'logout',
  'admin_panel_access',
  'aal1_blocked_attempt',
  'mfa_enrolled',
  'mfa_verified',
  'mfa_unenrolled',
  'mfa_challenge_failed',
  'password_changed',
  'sessions_revoked_others',
  'recovery_codes_regenerated',
  'recovery_code_used',
  'recovery_code_failed',
])

const ALWAYS_ALERT_EVENTS = new Set([
  'mfa_enrolled',
  'mfa_unenrolled',
  'password_changed',
  'sessions_revoked_others',
  'recovery_codes_regenerated',
  'recovery_code_used',
  'recovery_code_failed',
  'aal1_blocked_attempt',
])

const EVENT_LABELS: Record<string, string> = {
  login_success: 'Inicio de sesión administrativo',
  logout: 'Cierre de sesión administrativo',
  admin_panel_access: 'Acceso al panel administrativo',
  aal1_blocked_attempt: 'Intento de acceso sin verificación MFA (AAL1 bloqueado)',
  mfa_enrolled: 'Nuevo factor MFA (TOTP) activado',
  mfa_verified: 'Verificación MFA exitosa',
  mfa_unenrolled: 'Factor MFA revocado',
  mfa_challenge_failed: 'Código MFA incorrecto',
  password_changed: 'Contraseña administrativa actualizada',
  sessions_revoked_others: 'Cierre de otras sesiones administrativas',
  recovery_codes_regenerated: 'Códigos de recuperación MFA regenerados',
  recovery_code_used: 'Uso de código de recuperación MFA',
  recovery_code_failed: 'Intento fallido de código de recuperación MFA',
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

function getClientIp(request: Request): string | null {
  const cf = request.headers.get('cf-connecting-ip')
  if (cf) return cf.trim().slice(0, 64)
  const xff = request.headers.get('x-forwarded-for')
  if (xff) return xff.split(',')[0].trim().slice(0, 64)
  return null
}

function maskIp(ip: string | null): string {
  if (!ip) return 'No disponible'
  if (ip.includes('.')) {
    const parts = ip.split('.')
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.x.x`
  }
  return `${ip.slice(0, 12)}...`
}

function formatArgentinaDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      dateStyle: 'short',
      timeStyle: 'medium',
      hour12: false,
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

function generateRecoveryCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length])
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}`
}

async function sendSecurityAlertEmail(params: {
  recipientEmail: string
  eventType: string
  createdAtIso: string
  ipAddress: string | null
  userAgent: string
}) {
  if (!RESEND_API_KEY || !params.recipientEmail) return false
  const label = EVENT_LABELS[params.eventType] || params.eventType
  const argTime = formatArgentinaDate(params.createdAtIso)
  const safeAgent = escapeHtml(params.userAgent.slice(0, 180) || 'No disponible')
  const safeIp = escapeHtml(maskIp(params.ipAddress))

  const html = `<!doctype html><html><body style="margin:0;background:#f5f5f0;color:#202936;font-family:Arial,sans-serif"><div style="max-width:560px;margin:0 auto;padding:28px 18px"><div style="background:#fff;border:1px solid #e4e4dc;border-radius:12px;padding:28px"><p style="margin:0 0 12px;font-size:12px;font-weight:700;letter-spacing:.08em;color:#4f46e5">LABURANTE · ALERTA DE SEGURIDAD</p><h1 style="margin:0 0 14px;font-size:20px;line-height:1.3">${escapeHtml(label)}</h1><p style="margin:0 0 8px;font-size:14px"><strong>Fecha (Argentina):</strong> ${escapeHtml(argTime)}</p><p style="margin:0 0 8px;font-size:14px"><strong>Fecha (UTC):</strong> ${escapeHtml(params.createdAtIso)}</p><p style="margin:0 0 8px;font-size:14px"><strong>IP aproximada:</strong> ${safeIp}</p><p style="margin:0 0 18px;font-size:13px;color:#5b6470"><strong>Dispositivo:</strong> ${safeAgent}</p><p style="margin:0;font-size:13px;line-height:1.5;color:#5b6470">Si fuiste vos, no necesitás hacer nada. Si no reconocés esta actividad, revocá sesiones y cambiá tu contraseña de inmediato desde <a href="${escapeHtml(SITE_URL)}/admin?tab=security">Seguridad en LABURANTE</a>.</p></div></div></body></html>`

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: ADMIN_FROM_EMAIL,
        to: [params.recipientEmail],
        subject: `LABURANTE Seguridad · ${label}`,
        html,
      }),
    })
    return res.ok
  } catch {
    return false
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: adminCorsHeaders(request) })
  if (request.method !== 'POST') return adminJsonResponse(request, { error: 'method_not_allowed' }, 405)

  let body: Record<string, unknown> = {}
  try {
    body = await request.json()
  } catch {
    return adminJsonResponse(request, { error: 'invalid_json' }, 400)
  }

  const action = typeof body.action === 'string' ? body.action : ''

  // Acciones permitidas en AAL1 (para registrar intentos/desafíos MFA o recuperar acceso)
  const allowAal1 = action === 'record_event' || action === 'verify_recovery_code'
  const ctx = await verifyAdminSession(request, { allowAal1WhenEnrolled: allowAal1 })
  if (!ctx.ok) {
    return adminJsonResponse(request, { error: ctx.error }, ctx.status)
  }

  const ipAddress = getClientIp(request)
  const userAgent = (request.headers.get('User-Agent') || '').slice(0, 300)
  const deviceHash = await sha256Hex(`${ctx.user.id}:${userAgent}`)

  if (action === 'record_event') {
    const eventType = typeof body.event_type === 'string' ? body.event_type : ''
    if (!ALLOWED_EVENTS.has(eventType)) {
      return adminJsonResponse(request, { error: 'invalid_event_type' }, 400)
    }
    const result = body.result === 'failure' ? 'failure' : 'success'
    const safeMetadata = body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
      ? { note: typeof (body.metadata as any).note === 'string' ? (body.metadata as any).note.slice(0, 120) : undefined }
      : {}

    // Verificar si es una sesión nueva antes de insertar para no enviar alertas repetidas
    let isNewSessionOrDevice = false
    if ((eventType === 'login_success' || eventType === 'admin_panel_access') && result === 'success' && ctx.sessionId) {
      const { data: existingSession } = await ctx.adminClient
        .from('admin_security_events')
        .select('id')
        .eq('admin_user_id', ctx.user.id)
        .eq('session_id', ctx.sessionId)
        .in('event_type', ['login_success', 'admin_panel_access'])
        .limit(1)
        .maybeSingle()

      if (!existingSession) {
        isNewSessionOrDevice = true
      }
    }

    const nowIso = new Date().toISOString()
    const { error: insertError } = await ctx.adminClient.from('admin_security_events').insert({
      admin_user_id: ctx.user.id,
      event_type: eventType,
      result,
      session_id: ctx.sessionId,
      aal_level: ctx.aal,
      ip_address: ipAddress,
      user_agent: userAgent,
      device_hash: deviceHash,
      metadata: safeMetadata,
      created_at: nowIso,
    })

    if (insertError) {
      return adminJsonResponse(request, { error: 'audit_record_failed' }, 502)
    }

    let alertSent = false
    if (ALWAYS_ALERT_EVENTS.has(eventType) || isNewSessionOrDevice) {
      alertSent = await sendSecurityAlertEmail({
        recipientEmail: ctx.user.email || '',
        eventType,
        createdAtIso: nowIso,
        ipAddress,
        userAgent,
      })
    }

    return adminJsonResponse(request, { ok: true, alert_sent: alertSent, new_session: isNewSessionOrDevice })
  }

  if (action === 'list_events') {
    const page = Math.max(1, Number(body.page) || 1)
    const pageSize = Math.min(50, Math.max(5, Number(body.page_size) || 20))
    const eventFilter = typeof body.event_type === 'string' && body.event_type !== 'all' ? body.event_type : null
    const resultFilter = body.result === 'success' || body.result === 'failure' ? body.result : null
    const dateFrom = typeof body.date_from === 'string' && body.date_from ? body.date_from : null

    let query = ctx.adminClient
      .from('admin_security_events')
      .select('id, admin_user_id, event_type, result, session_id, aal_level, ip_address, user_agent, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1)

    if (eventFilter) query = query.eq('event_type', eventFilter)
    if (resultFilter) query = query.eq('result', resultFilter)
    if (dateFrom) query = query.gte('created_at', `${dateFrom}T00:00:00.000Z`)

    const { data, error, count } = await query
    if (error) return adminJsonResponse(request, { error: 'security_events_unavailable' }, 502)

    return adminJsonResponse(request, {
      events: data || [],
      total: count || 0,
      current_session_id: ctx.sessionId,
      aal: ctx.aal,
    })
  }

  if (action === 'get_recovery_codes_status') {
    const { count, error } = await ctx.adminClient
      .from('admin_recovery_codes')
      .select('id', { count: 'exact', head: true })
      .eq('admin_user_id', ctx.user.id)
      .is('used_at', null)

    if (error) return adminJsonResponse(request, { error: 'recovery_status_unavailable' }, 502)
    return adminJsonResponse(request, { remaining_count: count || 0 })
  }

  if (action === 'generate_recovery_codes') {
    const plainCodes = Array.from({ length: 8 }, () => generateRecoveryCode())
    const hashedRows = await Promise.all(
      plainCodes.map(async (code) => ({
        admin_user_id: ctx.user.id,
        code_hash: await sha256Hex(`${ctx.user.id}:${code.replace(/-/g, '').toUpperCase()}`),
      })),
    )

    await ctx.adminClient.from('admin_recovery_codes').delete().eq('admin_user_id', ctx.user.id)
    const { error: insertErr } = await ctx.adminClient.from('admin_recovery_codes').insert(hashedRows)
    if (insertErr) return adminJsonResponse(request, { error: 'recovery_generation_failed' }, 502)

    const nowIso = new Date().toISOString()
    await ctx.adminClient.from('admin_security_events').insert({
      admin_user_id: ctx.user.id,
      event_type: 'recovery_codes_regenerated',
      result: 'success',
      session_id: ctx.sessionId,
      aal_level: ctx.aal,
      ip_address: ipAddress,
      user_agent: userAgent,
      device_hash: deviceHash,
      created_at: nowIso,
    })

    await sendSecurityAlertEmail({
      recipientEmail: ctx.user.email || '',
      eventType: 'recovery_codes_regenerated',
      createdAtIso: nowIso,
      ipAddress,
      userAgent,
    })

    return adminJsonResponse(request, { codes: plainCodes })
  }

  if (action === 'verify_recovery_code') {
    const rawCode = typeof body.code === 'string' ? body.code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase() : ''
    if (rawCode.length < 8) {
      return adminJsonResponse(request, { error: 'invalid_recovery_code' }, 400)
    }

    const codeHash = await sha256Hex(`${ctx.user.id}:${rawCode}`)
    const { data: match, error: matchErr } = await ctx.adminClient
      .from('admin_recovery_codes')
      .select('id')
      .eq('admin_user_id', ctx.user.id)
      .eq('code_hash', codeHash)
      .is('used_at', null)
      .maybeSingle()

    const nowIso = new Date().toISOString()

    if (matchErr || !match) {
      await ctx.adminClient.from('admin_security_events').insert({
        admin_user_id: ctx.user.id,
        event_type: 'recovery_code_failed',
        result: 'failure',
        session_id: ctx.sessionId,
        aal_level: ctx.aal,
        ip_address: ipAddress,
        user_agent: userAgent,
        device_hash: deviceHash,
        created_at: nowIso,
      })
      await sendSecurityAlertEmail({
        recipientEmail: ctx.user.email || '',
        eventType: 'recovery_code_failed',
        createdAtIso: nowIso,
        ipAddress,
        userAgent,
      })
      return adminJsonResponse(request, { error: 'recovery_code_invalid_or_used' }, 403)
    }

    // Marcar código como consumido
    await ctx.adminClient
      .from('admin_recovery_codes')
      .update({ used_at: nowIso })
      .eq('id', match.id)
      .is('used_at', null)

    // Revocar factores MFA existentes para permitir reinscripción segura
    for (const factorId of ctx.verifiedFactorIds) {
      await ctx.adminClient.auth.admin.mfa.deleteFactor({
        id: factorId,
        userId: ctx.user.id,
      }).catch(() => {})
    }

    await ctx.adminClient.from('admin_security_events').insert({
      admin_user_id: ctx.user.id,
      event_type: 'recovery_code_used',
      result: 'success',
      session_id: ctx.sessionId,
      aal_level: ctx.aal,
      ip_address: ipAddress,
      user_agent: userAgent,
      device_hash: deviceHash,
      created_at: nowIso,
    })

    await sendSecurityAlertEmail({
      recipientEmail: ctx.user.email || '',
      eventType: 'recovery_code_used',
      createdAtIso: nowIso,
      ipAddress,
      userAgent,
    })

    return adminJsonResponse(request, { ok: true, recovered: true })
  }

  return adminJsonResponse(request, { error: 'unsupported_action' }, 400)
})
