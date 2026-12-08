import assert from 'node:assert/strict'
import test from 'node:test'
import { isCurrentAdminLoad, preserveAdminModuleValue, runAdminModule } from '../src/lib/admin-load.ts'

test('un módulo fallido conserva el valor anterior y no se confunde con vacío', async () => {
  const result = await runAdminModule('profiles', async () => { throw new Error('temporary_failure') }, 100)
  assert.equal(result.status, 'error')
  assert.deepEqual(preserveAdminModuleValue([{ id: 'previous' }], result as any), [{ id: 'previous' }])
})

test('los timeouts quedan identificados por módulo', async () => {
  const result = await runAdminModule('profile_cards', () => new Promise(() => {}), 5)
  assert.equal(result.status, 'timeout')
  if (result.status === 'timeout') assert.match(String((result.error as Error).message), /profile_cards/)
})

test('una carga vieja no puede sobrescribir una más reciente', () => {
  assert.equal(isCurrentAdminLoad(3, 3), true)
  assert.equal(isCurrentAdminLoad(3, 4), false)
})
