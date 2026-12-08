import assert from 'node:assert/strict'
import test from 'node:test'
import { buildEmailPreferenceResult, classifyEmailPreferenceError } from '../src/lib/notification-preference-status.ts'

test('preferencia inexistente conserva el valor predeterminado habilitado', () => {
  assert.deepEqual(buildEmailPreferenceResult(null, null), { enabled: true, status: 'missing', error: null })
  assert.deepEqual(buildEmailPreferenceResult({ email_notifications_enabled: false }, null), { enabled: false, status: 'found', error: null })
})

test('distingue permisos, tabla faltante y error temporal', () => {
  assert.equal(classifyEmailPreferenceError({ code: '42501', message: 'permission denied for table notification_preferences' }), 'permission_denied')
  assert.equal(classifyEmailPreferenceError({ code: '42P01', message: 'relation notification_preferences does not exist' }), 'table_missing')
  assert.equal(classifyEmailPreferenceError({ code: 'PGRST001', message: 'connection failed' }), 'temporary_error')
})
