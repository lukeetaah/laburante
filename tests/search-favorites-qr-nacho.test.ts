import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { shouldShowProfileCardQr } from '../src/lib/digital-card-rules.ts'

test('el QR solo se habilita para perfiles activos con tarjeta pública', () => {
  assert.equal(shouldShowProfileCardQr({ status: 'activo', intent: 'ofrecer', account_type: 'persona', public_card_key: 'abc123' }), true)
  assert.equal(shouldShowProfileCardQr({ status: 'oculto', intent: 'ofrecer', account_type: 'persona', public_card_key: 'abc123' }), false)
  assert.equal(shouldShowProfileCardQr({ status: 'activo', intent: 'buscar', account_type: 'persona', public_card_key: 'abc123' }), false)
  assert.equal(shouldShowProfileCardQr({ status: 'activo', intent: 'ofrecer', account_type: 'persona', public_card_key: null }), false)
})

test('la migración de favoritos aísla cada registro por usuario y perfil', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261211120000_search_favorites_and_qr.sql', import.meta.url), 'utf8')
  assert.match(sql, /PRIMARY KEY \(user_id, profile_id\)/)
  assert.match(sql, /auth\.uid\(\) = user_id/)
  assert.match(sql, /get_public_digital_card_keys/)
})

test('Nacho usa un único agente y una única carga del script global', async () => {
  const source = await readFile(new URL('../src/components/layout/NachoAssistant.tsx', import.meta.url), 'utf8')
  assert.equal((source.match(/agent_4601m9jfzxcmftfsa8wqy9yp7jew/g) || []).length, 1)
  assert.equal((source.match(/convai-widget-embed/g) || []).length, 1)
  assert.match(source, /const user = useAuthStore/)
  assert.match(source, /open && Boolean\(user\) && widgetReady/)
  assert.match(source, /setAuthPromptOpen\(true\)/)
  assert.match(source, /loginHref/)
  assert.match(source, /registerHref/)
  assert.match(source, /'use-rtc': 'true'/)
  assert.match(source, /variant: 'full'/)
  assert.match(source, /layout: 'page'/)
  assert.match(source, /setOpen\(false\)/)
})

test('las descripciones de tarjetas no usan recorte por line-clamp', async () => {
  const source = await readFile(new URL('../src/components/profile/DigitalCardView.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /bio[\s\S]{0,300}line-clamp-2/)
  assert.match(source, /whitespace-pre-line/)
})
