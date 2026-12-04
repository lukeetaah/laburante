import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyAdminRecovery, describeAdminRecoveryCategory } from '../src/lib/admin-recovery.ts'

test('clasifica la recuperación en categorías mutuamente excluyentes', () => {
  const result = classifyAdminRecovery(
    [
      { user_id: 'auth-only', created_at: '2026-12-01T00:00:00Z', email_confirmed_at: '2026-12-01T00:01:00Z', name: 'A' },
      { user_id: 'partial', created_at: '2026-12-02T00:00:00Z', email_confirmed_at: '2026-12-02T00:01:00Z', name: 'B' },
      { user_id: 'wa', created_at: '2026-12-03T00:00:00Z', email_confirmed_at: '2026-12-03T00:01:00Z', name: 'C' },
      { user_id: 'card', created_at: '2026-12-04T00:00:00Z', email_confirmed_at: '2026-12-04T00:01:00Z', name: 'D' },
      { user_id: 'ready', created_at: '2026-12-05T00:00:00Z', email_confirmed_at: '2026-12-05T00:01:00Z', name: 'E' },
    ],
    [
      { id: 'partial', name: 'B', completion_percent: 40, whatsapp_verified: false, card_visibility_status: 'not_created', updated_at: '2026-12-02T01:00:00Z' },
      { id: 'wa', name: 'C', completion_percent: 40, whatsapp_verified: true, card_visibility_status: 'not_created', updated_at: '2026-12-03T01:00:00Z' },
      { id: 'card', name: 'D', completion_percent: 100, whatsapp_verified: true, card_visibility_status: 'draft', updated_at: '2026-12-04T01:00:00Z' },
      { id: 'ready', name: 'E', completion_percent: 100, whatsapp_verified: true, card_visibility_status: 'published', updated_at: '2026-12-05T01:00:00Z' },
    ],
  )

  assert.deepEqual(result.counts, {
    auth_without_profile: 1,
    profile_partially_loaded: 1,
    whatsapp_verified_profile_incomplete: 1,
    profile_complete_card_pending: 1,
    inconsistent_record: 0,
  })
  assert.equal(result.rows.length, 4)
  assert.deepEqual(result.rows.map((row) => row.category).sort(), [
    'auth_without_profile',
    'profile_complete_card_pending',
    'profile_partially_loaded',
    'whatsapp_verified_profile_incomplete',
  ].sort())
})

test('permite identificar registros inconsistentes sin duplicarlos', () => {
  const result = classifyAdminRecovery(
    [],
    [{ id: 'orphan-profile', name: 'Perfil', completion_percent: 100, card_visibility_status: 'published' }],
    ['orphan-profile'],
  )

  assert.equal(result.counts.inconsistent_record, 1)
  assert.equal(result.rows[0].category, 'inconsistent_record')
  assert.equal(describeAdminRecoveryCategory('auth_without_profile'), 'Cuenta Auth sin perfil')
})
