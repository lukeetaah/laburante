import { adminCorsHeaders, adminJsonResponse, verifyAdminSession } from '../_shared/admin-auth.ts'

const JURISDICTIONS = [
  ['AR-B', 'Buenos Aires', ['buenos aires']],
  ['AR-C', 'CABA', ['caba', 'ciudad autonoma de buenos aires']],
  ['AR-K', 'Catamarca', ['catamarca']],
  ['AR-H', 'Chaco', ['chaco']],
  ['AR-U', 'Chubut', ['chubut']],
  ['AR-X', 'Córdoba', ['cordoba']],
  ['AR-W', 'Corrientes', ['corrientes']],
  ['AR-E', 'Entre Ríos', ['entre rios']],
  ['AR-P', 'Formosa', ['formosa']],
  ['AR-Y', 'Jujuy', ['jujuy']],
  ['AR-L', 'La Pampa', ['la pampa']],
  ['AR-F', 'La Rioja', ['la rioja']],
  ['AR-M', 'Mendoza', ['mendoza']],
  ['AR-N', 'Misiones', ['misiones']],
  ['AR-Q', 'Neuquén', ['neuquen']],
  ['AR-R', 'Río Negro', ['rio negro']],
  ['AR-A', 'Salta', ['salta']],
  ['AR-J', 'San Juan', ['san juan']],
  ['AR-D', 'San Luis', ['san luis']],
  ['AR-Z', 'Santa Cruz', ['santa cruz']],
  ['AR-S', 'Santa Fe', ['santa fe']],
  ['AR-G', 'Santiago del Estero', ['santiago del estero']],
  ['AR-V', 'Tierra del Fuego', ['tierra del fuego', 'tierra del fuego antartida e islas del atlantico sur']],
  ['AR-T', 'Tucumán', ['tucuman']],
] as const

function headers(request: Request) {
  return adminCorsHeaders(request)
}

function json(request: Request, body: Record<string, unknown>, status = 200) {
  return adminJsonResponse(request, body, status)
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: headers(request) })
  if (request.method !== 'POST') return json(request, { error: 'method_not_allowed' }, 405)

  const ctx = await verifyAdminSession(request)
  if (!ctx.ok) return json(request, { error: ctx.error }, ctx.status)

  const admin = ctx.adminClient
  const { data, error } = await admin.rpc('admin_get_profile_presence_counts')
  if (error || !Array.isArray(data) || data.length !== JURISDICTIONS.length) return json(request, { error: 'presence_data_unavailable' }, 502)
  const rows = data as Array<{ code: string; name: string; profile_count: number; total_profiles: number; unmapped_profiles: number }>
  const expectedCodes = new Set(JURISDICTIONS.map(([code]) => code))
  if (rows.some((row) => !expectedCodes.has(row.code) || !Number.isFinite(Number(row.profile_count)))) {
    return json(request, { error: 'presence_data_invalid' }, 502)
  }
  const firstTotals = rows[0]

  return json(request, {
    jurisdictions: rows.map((row) => ({ code: row.code, name: row.name, count: Number(row.profile_count) })),
    total_profiles: Number(firstTotals.total_profiles) - Number(firstTotals.unmapped_profiles),
    unmapped_profiles: Number(firstTotals.unmapped_profiles),
  })
})
