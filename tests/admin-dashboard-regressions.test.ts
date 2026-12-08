import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const adminPage = readFileSync('src/pages/Admin.tsx', 'utf8')
const migration = readFileSync('supabase/migrations/20261208120000_repair_notification_preferences_permissions.sql', 'utf8')

test('las tarjetas administrativas no hacen consultas individuales de tarjetas públicas', () => {
  assert.doesNotMatch(adminPage, /get_public_digital_card/)
  assert.match(adminPage, /profile_cards/)
  assert.match(adminPage, /profileCardsResult\.status === 'success'/)
})

test('la carga administrativa usa módulos independientes y preserva resultados', () => {
  assert.match(adminPage, /runAdminModule/)
  assert.match(adminPage, /se conservaron los últimos datos válidos/)
  assert.match(adminPage, /isCurrentAdminLoad\(requestId, loadRequestRef\.current\)/)
  assert.doesNotMatch(adminPage, /withTimeout\(Promise\.all/)
})

test('la migración de preferencias mantiene RLS y privilegios mínimos', () => {
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/)
  assert.match(migration, /REVOKE ALL ON TABLE public\.notification_preferences FROM anon/)
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE ON TABLE public\.notification_preferences TO authenticated/)
  assert.doesNotMatch(migration, /GRANT DELETE/)
  assert.match(migration, /select auth\.uid\(\)/)
})
