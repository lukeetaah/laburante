import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || ''
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
const SITE_URL = Deno.env.get('SITE_URL') || 'https://laburante.ar'

const AUDIENCES = {
  auth_without_profile: { label: 'cuentas con Auth pero sin perfil', title: 'Tu perfil te está esperando en LABURANTE', message: 'Tu cuenta ya está creada. Cuando quieras, podés terminar tu perfil y contar qué hacés para que más personas puedan encontrarte. Si te parece bien, podés continuar desde el botón de abajo.' },
  profile_incomplete: { label: 'perfiles con datos incompletos', title: 'Podés completar tu perfil en LABURANTE', message: 'Ya diste algunos pasos. Si te queda un momento, podés completar los datos que faltan para que tu perfil sea más claro y otras personas sepan cómo contactarte. Podés continuar desde el botón de abajo.' },
  inactive_profile: { label: 'perfiles sin actividad reciente', title: 'Volvé a activar tu perfil en LABURANTE', message: 'Revisá tus servicios y datos, y compartí tu perfil desde LABURANTE para que puedan encontrarte nuevamente.' },
} as const

type Audience = keyof typeof AUDIENCES
type AdminClient = ReturnType<typeof createClient>
type Candidate = { id: string; name: string; email: string | null; slug: string | null; activitySnapshot: string; emailEnabled: boolean; completion: number | null; dedupeKey: string }

function headers(request: Request) {
  const origin = request.headers.get('Origin') || ''
  const allowed = origin === SITE_URL || origin === 'https://laburante.ar' || origin === 'https://www.laburante.ar' || origin.endsWith('.vercel.app') || origin === 'http://localhost:5173' || origin === 'http://localhost:3000' || origin === 'http://127.0.0.1:5173' || origin === 'http://127.0.0.1:3000'
  return { 'Access-Control-Allow-Origin': allowed ? origin : SITE_URL, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-region, baggage, traceparent, tracestate, sentry-trace, x-cron-secret, x-supabase-api-version', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Content-Type': 'application/json' }
}
function json(request: Request, body: Record<string, unknown>, status = 200) { return new Response(JSON.stringify(body), { status, headers: headers(request) }) }
function validUuid(value: unknown): value is string { return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value) }
function normalizeIntent(value: unknown) { const normalized = String(value || '').trim().toLowerCase(); return normalized === 'buscar' || normalized === 'ofrecer' || normalized === 'ambas' ? normalized : 'ofrecer' }
function hasText(value: unknown) { return typeof value === 'string' && value.trim().length > 0 }
function profileCompletion(profile: any) {
  if (profile.account_type === 'empresa') {
    const checks = [hasText(profile.name), hasText(profile.provincia) && hasText(profile.localidad), Boolean(profile.contact_methods?.some((item: any) => hasText(item?.value))), hasText(profile.bio), Boolean(profile.photo_url)]
    return Math.round((checks.filter(Boolean).length / checks.length) * 100)
  }
  const checks = [hasText(profile.name), hasText(profile.bio), hasText(profile.provincia) && hasText(profile.localidad), Boolean(profile.contact_methods?.some((item: any) => hasText(item?.value)))]
  if (normalizeIntent(profile.intent) === 'buscar') checks.push(Boolean(profile.modalidad))
  else checks.push(Boolean(profile.modalidad), Boolean(profile.disponibilidad), Boolean(profile.skills?.length || profile.services?.length), Boolean(profile.photo_url || profile.resume_url))
  return Math.round((checks.filter(Boolean).length / checks.length) * 100)
}
function displayName(user: any, profile?: any) {
  const profileName = typeof profile?.name === 'string' ? profile.name.trim() : ''
  if (profileName) return profileName
  const metadata = user.user_metadata || {}
  const metadataName = metadata.full_name || metadata.name || metadata.display_name
  if (typeof metadataName === 'string' && metadataName.trim()) return metadataName.trim()
  return user.email || 'Cuenta sin nombre'
}

async function getCandidates(admin: AdminClient, audience: Audience) {
  const { data: authData, error: authError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 })
  if (authError) throw new Error('auth_users_unavailable')
  const users = (authData.users || []).filter((user) => Boolean(user.email_confirmed_at) && !user.deleted_at && (user.app_metadata as Record<string, unknown>)?.role !== 'admin')
  const ids = users.map((user) => user.id)
  if (!ids.length) return [] as Candidate[]
  const [{ data: profiles, error: profilesError }, { data: activity }, { data: preferences }] = await Promise.all([
    admin.from('profiles').select('id, slug, status, name, bio, provincia, localidad, modalidad, disponibilidad, photo_url, resume_url, intent, account_type, skills(id), services(id), contact_methods(id, value)').in('id', ids),
    admin.from('user_activity').select('user_id, last_activity_at').in('user_id', ids),
    admin.from('notification_preferences').select('user_id, email_notifications_enabled').in('user_id', ids),
  ])
  if (profilesError) throw new Error('profiles_unavailable')
  const profileById = new Map((profiles || []).map((profile: any) => [profile.id, profile]))
  const activityById = new Map((activity || []).map((row: any) => [row.user_id, row.last_activity_at]))
  const prefById = new Map((preferences || []).map((row: any) => [row.user_id, row.email_notifications_enabled !== false]))
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000
  return users.flatMap((user) => {
    const profile = profileById.get(user.id)
    if (profile && ['suspendido', 'eliminado'].includes(profile.status)) return []
    const completion = profile ? profileCompletion(profile) : null
    if (audience === 'auth_without_profile' && profile) return []
    if (audience === 'profile_incomplete' && (!profile || completion === 100)) return []
    if (audience === 'inactive_profile') {
      if (!profile) return []
      const lastActive = activityById.get(user.id)
      const signInAt = user.last_sign_in_at ? new Date(user.last_sign_in_at).getTime() : 0
      const activityAt = lastActive ? new Date(lastActive).getTime() : 0
      if (Math.max(signInAt, activityAt) > cutoff) return []
    }
    return [{ id: user.id, name: displayName(user, profile), email: user.email || null, slug: profile?.slug || null, activitySnapshot: activityById.get(user.id) || user.last_sign_in_at || user.created_at, emailEnabled: prefById.get(user.id) !== false, completion, dedupeKey: `admin-recovery:${audience}:${user.id}` }]
  })
}

async function existingNotificationIds(admin: AdminClient, candidates: Candidate[]) {
  if (!candidates.length) return new Set<string>()
  const { data, error } = await admin.from('notifications').select('dedupe_key').in('dedupe_key', candidates.map((candidate) => candidate.dedupeKey))
  if (error) throw new Error('notification_lookup_unavailable')
  return new Set((data || []).map((row: any) => row.dedupe_key).filter(Boolean))
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: headers(request) })
  if (request.method !== 'POST') return json(request, { error: 'method_not_allowed' }, 405)
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) return json(request, { error: 'server_configuration_error' }, 503)
  const authorization = request.headers.get('Authorization') || ''
  if (!authorization.startsWith('Bearer ')) return json(request, { error: 'unauthorized' }, 401)
  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } })
  const { data: authData, error: authError } = await userClient.auth.getUser()
  if (authError || !authData.user) return json(request, { error: 'unauthorized' }, 401)
  if ((authData.user.app_metadata as Record<string, unknown>)?.role !== 'admin') return json(request, { error: 'unauthorized_admin_access' }, 403)
  let body: { mode?: unknown; campaign_id?: unknown; send_email?: unknown; audience?: unknown }
  try { body = await request.json() } catch { return json(request, { error: 'invalid_json' }, 400) }
  const mode = body.mode === 'send' ? 'send' : 'preview'
  if (!Object.prototype.hasOwnProperty.call(AUDIENCES, body.audience)) return json(request, { error: 'audience_required' }, 400)
  const audience = body.audience as Audience
  const campaignId = validUuid(body.campaign_id) ? body.campaign_id : crypto.randomUUID()
  const content = AUDIENCES[audience]
  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  try {
    const candidates = await getCandidates(admin, audience)
    const existingKeys = await existingNotificationIds(admin, candidates)
    const emailCandidates = candidates.filter((candidate) => candidate.emailEnabled && candidate.email)
    const result = { campaign_id: campaignId, audience, audience_label: content.label, mode, title: content.title, message: content.message, link: '/crear-perfil', eligible: candidates.length, channels: { in_app: candidates.length, email: emailCandidates.length, email_excluded_by_preference: candidates.length - emailCandidates.length, push: 0 }, already_contacted: candidates.filter((candidate) => existingKeys.has(candidate.dedupeKey)).length, recipients: candidates.map((candidate) => ({ id: candidate.id, name: candidate.name, email: candidate.email, email_enabled: candidate.emailEnabled && Boolean(candidate.email), completion: candidate.completion })), excluded: { recently_active_or_never_inactive: 0, suspended_or_missing_profile: 0, unconfirmed_or_admin: 0 } }
    if (mode === 'preview') return json(request, result)
    let created = 0
    let alreadyProcessed = 0
    let emailRequested = 0
    let emailSent = 0
    let emailSkipped = 0
    let emailFailed = 0
    for (const candidate of candidates) {
      let notificationId: string | undefined
      const inserted = await admin.from('notifications').insert({ user_id: candidate.id, created_by: authData.user.id, dedupe_key: candidate.dedupeKey, title: content.title, message: content.message, type: 'system', link: '/crear-perfil' }).select('id').maybeSingle()
      if (inserted.error) {
        const existing = await admin.from('notifications').select('id').eq('dedupe_key', candidate.dedupeKey).maybeSingle()
        notificationId = existing.data?.id
        if (!notificationId) { emailFailed++; continue }
        alreadyProcessed++
      } else {
        notificationId = inserted.data?.id
        if (!notificationId) { emailFailed++; continue }
        created++
      }
      const reminder = await admin.from('inactive_user_reminders').insert({ user_id: candidate.id, notification_id: notificationId, activity_snapshot: candidate.activitySnapshot, status: 'sent', sent_at: new Date().toISOString() })
      if (reminder.error && !String(reminder.error.message || '').toLowerCase().includes('duplicate')) await admin.from('inactive_user_reminders').update({ status: 'sent', sent_at: new Date().toISOString() }).eq('notification_id', notificationId)
      if (candidate.emailEnabled && candidate.email && body.send_email !== false) {
        emailRequested++
        try {
          const emailResponse = await fetch(`${SUPABASE_URL}/functions/v1/send-notification-email`, { method: 'POST', headers: { Authorization: authorization, 'Content-Type': 'application/json' }, body: JSON.stringify({ notification_id: notificationId }) })
          const emailData = await emailResponse.json().catch(() => ({}))
          if (!emailResponse.ok || emailData?.error) emailFailed++
          else if (emailData?.status === 'sent') emailSent++
          else emailSkipped++
        } catch { emailFailed++ }
      } else emailSkipped++
    }
    return json(request, { ...result, mode, result: { created, already_processed: alreadyProcessed, email_requested: emailRequested, email_sent: emailSent, email_skipped: emailSkipped, email_failed: emailFailed, email_failed_or_skipped: emailFailed + emailSkipped } })
  } catch (error) {
    console.error('reactivation_campaign_failed', { message: error instanceof Error ? error.message : 'unknown' })
    return json(request, { error: 'campaign_unavailable' }, 502)
  }
})
