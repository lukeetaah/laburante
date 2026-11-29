import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import {
  getCanonicalCardUrl,
  getDigitalCardContactHref,
  shouldShowProfileCardQr,
} from '../src/lib/digital-card-rules.ts'
import { generateQrSvgString } from '../src/lib/qr-service.ts'
import {
  EphemeralBurstRateLimiter,
  hmacSha256Hex,
  isAutomatedRequestHeaders,
  resolveEphemeralDedupeSeed,
} from '../supabase/functions/record-card-view/guard.ts'

const root = resolve(import.meta.dirname, '..')
const read = (relPath: string) => readFileSync(resolve(root, relPath), 'utf8')

test('QR en buscador: perfil activo que ofrece trabajo con tarjeta pública muestra QR', () => {
  assert.equal(
    shouldShowProfileCardQr({
      status: 'activo',
      intent: 'ofrecer',
      account_type: 'persona',
      public_card_key: 'k8m2p9x4w7',
    }),
    true
  )
  assert.equal(
    shouldShowProfileCardQr({
      status: 'activo',
      intent: 'ambas',
      account_type: 'persona',
      public_card_key: 'm9n3q7z2p1',
    }),
    true
  )
})

test('QR en buscador: no muestra QR para perfil sin tarjeta, pausado, suspendido, empresa o cuenta de búsqueda', () => {
  assert.equal(
    shouldShowProfileCardQr({ status: 'activo', intent: 'ofrecer', account_type: 'persona', public_card_key: null }),
    false
  )
  assert.equal(
    shouldShowProfileCardQr({ status: 'activo', intent: 'ofrecer', account_type: 'persona', public_card_key: '   ' }),
    false
  )
  assert.equal(
    shouldShowProfileCardQr({ status: 'oculto', intent: 'ofrecer', account_type: 'persona', public_card_key: 'k8m2p9x4w7' }),
    false
  )
  assert.equal(
    shouldShowProfileCardQr({ status: 'suspendido', intent: 'ofrecer', account_type: 'persona', public_card_key: 'k8m2p9x4w7' }),
    false
  )
  assert.equal(
    shouldShowProfileCardQr({ status: 'activo', intent: 'buscar', account_type: 'persona', public_card_key: 'k8m2p9x4w7' }),
    false
  )
  assert.equal(
    shouldShowProfileCardQr({ status: 'activo', intent: 'ofrecer', account_type: 'empresa', public_card_key: 'k8m2p9x4w7' }),
    false
  )
})

test('QR en ProfileCard: genera URL canónica única por persona, SVG escaneable y referencia accesible', async () => {
  const urlA = getCanonicalCardUrl('cardkeyaaa1')
  const urlB = getCanonicalCardUrl('cardkeybbb2')
  assert.notEqual(urlA, urlB)
  assert.ok(urlA.endsWith('/t/cardkeyaaa1'))
  assert.ok(urlB.endsWith('/t/cardkeybbb2'))

  const svgA = await generateQrSvgString(urlA, { margin: 2, width: 128 })
  const svgB = await generateQrSvgString(urlB, { margin: 2, width: 128 })
  assert.ok(svgA.startsWith('<svg') && svgB.startsWith('<svg'))
  assert.notEqual(svgA, svgB)

  const profileCardSource = read('src/components/profile/ProfileCard.tsx')
  assert.ok(profileCardSource.includes('shouldShowProfileCardQr(profile)'))
  assert.ok(profileCardSource.includes('aria-label={`Tarjeta digital de ${profile.name}`}'))
  assert.ok(profileCardSource.includes('to={`/t/${encodeURIComponent(cardKey)}`}'))
  assert.ok(profileCardSource.includes('bg-white'))
})

test('Hidratación por lote en buscador: profile-store consulta tarjetas en una sola RPC sin N+1', () => {
  const storeSource = read('src/stores/profile-store.ts')
  assert.ok(storeSource.includes('fetchPublicDigitalCardKeysByProfileIds(profileIds)'))
  assert.equal(storeSource.includes("from('profile_cards')"), false)
})

test('Privacidad y contacto directo: get_public_digital_card exige is_public = true, rechaza buscar/pausadas/deshabilitadas y permite visitantes anónimos', () => {
  const migration = read('supabase/migrations/20261129180000_digital_card_qr_views_and_privacy.sql')
  assert.ok(migration.includes("v_profile.status IS DISTINCT FROM 'activo'"))
  assert.ok(migration.includes("COALESCE(v_profile.intent, 'ofrecer') = 'buscar'"))
  assert.ok(migration.includes("IF v_config->'enabled' = 'false'::jsonb THEN"))
  assert.ok(migration.includes('AND c.is_public = true'))
  assert.equal(migration.includes('IF v_is_authenticated THEN'), false)

  const pageSource = read('src/pages/DigitalCardPage.tsx')
  assert.ok(pageSource.includes('contactsLocked={Boolean(cardData.contacts_locked)}'))
  assert.equal(pageSource.includes('Ingresá para ver contactos'), false)
})

test('Seguridad de enlaces de contacto: bloquea protocolos inseguros como javascript:, data: y vbscript:', () => {
  assert.equal(getDigitalCardContactHref('web', 'javascript:alert(1)'), undefined)
  assert.equal(getDigitalCardContactHref('portfolio', 'data:text/html,<script>alert(1)</script>'), undefined)
  assert.equal(getDigitalCardContactHref('linkedin', 'vbscript:msgbox(1)'), undefined)
  assert.equal(getDigitalCardContactHref('whatsapp', '+54 9 11 5555-1234'), 'https://wa.me/5491155551234')
  assert.equal(getDigitalCardContactHref('web', 'ejemplo.com.ar'), 'https://ejemplo.com.ar')
  assert.equal(getDigitalCardContactHref('email', 'hola@laburante.ar'), 'mailto:hola@laburante.ar')
})

test('Estadísticas y deduplicación: Edge Function excluye propietario, admin, bots, usa HMAC-SHA256 y limpieza acotada', () => {
  const edgeFn = read('supabase/functions/record-card-view/index.ts')
  assert.ok(edgeFn.includes("reason: 'bot_excluded'"))
  assert.ok(edgeFn.includes("reason: 'owner_excluded'"))
  assert.ok(edgeFn.includes("reason: 'admin_excluded'"))
  assert.ok(edgeFn.includes("reason: 'card_unavailable'"))
  assert.ok(edgeFn.includes("error: 'rate_limit_exceeded'"))
  assert.ok(edgeFn.includes('hmacSha256Hex'))
  assert.ok(edgeFn.includes("rpc('record_digital_card_view_internal'"))
  assert.equal(edgeFn.includes('anonymous-client'), false)

  const migration = read('supabase/migrations/20261129180000_digital_card_qr_views_and_privacy.sql')
  assert.ok(migration.includes('LIMIT 100'))

  const pageSource = read('src/pages/DigitalCardPage.tsx')
  assert.ok(pageSource.includes('if (!cardData || loading || notFound || !identifier) return'))
  assert.ok(pageSource.includes("document.visibilityState !== 'visible'"))

  const cardConfigSource = read('src/pages/CardConfigPage.tsx')
  assert.equal(cardConfigSource.includes('recordDigitalCardView'), false)
  assert.ok(cardConfigSource.includes('fetchMyDigitalCardStats'))
})

test('Deduplicación por token efímero: dos tokens distintos detrás de la misma IP no colisionan', async () => {
  const sharedIpHeaders = new Headers({ 'x-forwarded-for': '190.10.20.30', 'User-Agent': 'Mozilla/5.0' })
  const resA = resolveEphemeralDedupeSeed(sharedIpHeaders, 'token_usuario_aaa_123456')
  const resB = resolveEphemeralDedupeSeed(sharedIpHeaders, 'token_usuario_bbb_789012')

  assert.equal(resA.hasValidToken, true)
  assert.equal(resB.hasValidToken, true)
  assert.notEqual(resA.seed, resB.seed)

  const hashA = await hmacSha256Hex('server-secret', `dedupe:prof1:1:${resA.seed}`)
  const hashB = await hmacSha256Hex('server-secret', `dedupe:prof1:1:${resB.seed}`)
  assert.notEqual(hashA, hashB)
})

test('Ausencia de token y ausencia de IP: rechaza contexto vacío sin bucket compartido anonymous-client', () => {
  const emptyHeaders = new Headers({ 'User-Agent': 'Mozilla/5.0' })
  const res = resolveEphemeralDedupeSeed(emptyHeaders, undefined)
  assert.equal(res.seed, null)
  assert.equal(res.hasValidToken, false)

  const withIp = resolveEphemeralDedupeSeed(new Headers({ 'cf-connecting-ip': '200.1.2.3' }), 'corto')
  assert.equal(withIp.seed, 'ip:200.1.2.3')
  assert.equal(withIp.hasValidToken, false)
})

test('Rate limiting: frena rotación de tokens, ráfagas por ventana y requests concurrentes', async () => {
  const limiter = new EphemeralBurstRateLimiter({
    maxRequestsPerWindow: 5,
    maxDistinctTokensPerWindow: 3,
    windowMs: 60_000,
  })
  const now = 1_000_000

  // Rotación de tokens desde una misma clave de IP
  assert.equal(limiter.check('ip-hash-1', 'token_aaaaaaaaaaaa_01', now).allowed, true)
  assert.equal(limiter.check('ip-hash-1', 'token_bbbbbbbbbbbb_02', now).allowed, true)
  assert.equal(limiter.check('ip-hash-1', 'token_cccccccccccc_03', now).allowed, true)
  const rotated = limiter.check('ip-hash-1', 'token_dddddddddddd_04', now)
  assert.equal(rotated.allowed, false)
  assert.equal(rotated.reason, 'token_rotation_limit')

  // Ráfaga con el mismo token y concurrencia paralela
  const concurrentResults = await Promise.all(
    Array.from({ length: 6 }, () => Promise.resolve(limiter.check('ip-hash-2', 'token_zzzzzzzzzzzz_99', now)))
  )
  const allowedCount = concurrentResults.filter((r) => r.allowed).length
  const blockedCount = concurrentResults.filter((r) => !r.allowed && r.reason === 'burst_limit').length
  assert.equal(allowedCount, 5)
  assert.equal(blockedCount, 1)

  // Al expirar la ventana vuelve a permitir
  assert.equal(limiter.check('ip-hash-2', 'token_zzzzzzzzzzzz_99', now + 60_001).allowed, true)
})

test('Exclusión de bots y prefetch en cabeceras HTTP', () => {
  assert.equal(isAutomatedRequestHeaders(new Headers({ 'User-Agent': 'WhatsApp/2.23' })), true)
  assert.equal(isAutomatedRequestHeaders(new Headers({ 'User-Agent': 'Mozilla/5.0', 'Sec-Purpose': 'prefetch' })), true)
  assert.equal(isAutomatedRequestHeaders(new Headers({ 'User-Agent': '' })), true)
  assert.equal(
    isAutomatedRequestHeaders(new Headers({ 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36' })),
    false
  )
})

test('Políticas MFA en profile_cards: la migración 20261129160000 exige is_admin_with_mfa()', () => {
  const mfaMigration = read('supabase/migrations/20261129160000_admin_mfa_security_audit_and_storage_hardening.sql')
  assert.ok(mfaMigration.includes('public.is_admin_with_mfa()'))
  assert.ok(mfaMigration.includes('Admins can read all digital card configs'))
})

test('Seguridad RLS y RPCs de estadísticas: sin acceso anónimo/directo, identidad desde auth.uid() y admin vía app_metadata', () => {
  const migration = read('supabase/migrations/20261129180000_digital_card_qr_views_and_privacy.sql')
  assert.ok(migration.includes('ALTER TABLE public.profile_card_daily_views ENABLE ROW LEVEL SECURITY'))
  assert.ok(migration.includes('REVOKE ALL ON public.profile_card_daily_views FROM anon'))
  assert.ok(migration.includes('REVOKE ALL ON public.profile_card_daily_views FROM authenticated'))
  assert.ok(migration.includes('ALTER TABLE public.profile_card_view_dedupe ENABLE ROW LEVEL SECURITY'))
  assert.ok(migration.includes('REVOKE ALL ON public.profile_card_view_dedupe FROM anon'))
  assert.ok(migration.includes('REVOKE ALL ON FUNCTION public.record_digital_card_view_internal(UUID, TEXT, INTEGER) FROM authenticated'))
  assert.ok(migration.includes('CREATE OR REPLACE FUNCTION public.get_my_digital_card_stats()'))
  assert.ok(migration.includes('v_uid UUID := auth.uid()'))
  assert.ok(migration.includes('REVOKE ALL ON FUNCTION public.get_my_digital_card_stats() FROM anon'))
  assert.ok(migration.includes("COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') IS DISTINCT FROM 'admin'"))
  assert.ok(migration.includes('REVOKE ALL ON FUNCTION public.get_admin_digital_card_stats(INTEGER) FROM anon'))
})

test('RLS de profile_cards intacta: solo lectura propia o admin por app_metadata', () => {
  const adminRls = read('supabase/migrations/20261129143000_admin_read_profile_cards.sql')
  assert.ok(adminRls.includes("auth.jwt() -> 'app_metadata' ->> 'role'"))
  assert.equal(adminRls.includes('user_metadata'), false)
})
