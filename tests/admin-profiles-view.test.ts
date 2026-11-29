import assert from 'node:assert/strict'
import test from 'node:test'
import {
  classifyCardVisibility,
  classifyProfileVisibility,
  describeCardVisibility,
  describeProfileVisibility,
  matchesCardVisibilityFilter,
  matchesLastLoginFilter,
  matchesProfileVisibilityFilter,
  paginateAdminProfiles,
  sortAdminProfiles,
} from '../src/lib/admin-profiles-view.ts'

test('classifyProfileVisibility distingue activo, oculto, suspendido y otros', () => {
  assert.equal(classifyProfileVisibility('activo'), 'visible')
  assert.equal(classifyProfileVisibility('oculto'), 'paused')
  assert.equal(classifyProfileVisibility('suspendido'), 'suspended')
  assert.equal(classifyProfileVisibility('borrador'), 'other')
  assert.equal(classifyProfileVisibility(null), 'other')
  assert.equal(classifyProfileVisibility(undefined), 'other')
})

test('classifyCardVisibility cubre los 6 estados de visibilidad de tarjeta', () => {
  assert.equal(
    classifyCardVisibility('activo', { card_key: 'abc123', config: { enabled: true } }, 'RPC error'),
    'error'
  )
  assert.equal(classifyCardVisibility('activo', null), 'not_created')
  assert.equal(classifyCardVisibility('activo', undefined), 'not_created')
  assert.equal(
    classifyCardVisibility('activo', { card_key: 'abc123', config: { enabled: false } }),
    'disabled'
  )
  assert.equal(
    classifyCardVisibility('activo', { card_key: '   ', config: { enabled: true } }),
    'draft'
  )
  assert.equal(
    classifyCardVisibility('activo', { card_key: null, config: { enabled: true } }),
    'draft'
  )
  assert.equal(
    classifyCardVisibility('oculto', { card_key: 'abc123', config: { enabled: true } }),
    'unavailable_profile_status'
  )
  assert.equal(
    classifyCardVisibility('suspendido', { card_key: 'abc123', config: {} }),
    'unavailable_profile_status'
  )
  assert.equal(
    classifyCardVisibility('activo', { card_key: 'abc123', config: { enabled: true } }),
    'published'
  )
  assert.equal(
    classifyCardVisibility('activo', { card_key: 'abc123', config: {} }),
    'published'
  )
})

test('matchesLastLoginFilter filtra correctamente con límites de 7, 30 y 90 días y nunca', () => {
  const now = Date.parse('2026-11-28T15:00:00.000Z')
  const DAY = 24 * 60 * 60 * 1000
  const ts6d = new Date(now - 6 * DAY).toISOString()
  const ts7dExact = new Date(now - 7 * DAY).toISOString()
  const ts15d = new Date(now - 15 * DAY).toISOString()
  const ts30dExact = new Date(now - 30 * DAY).toISOString()
  const ts45d = new Date(now - 45 * DAY).toISOString()
  const ts90dExact = new Date(now - 90 * DAY).toISOString()
  const ts120d = new Date(now - 120 * DAY).toISOString()

  assert.equal(matchesLastLoginFilter('never', null, 'todos', now), true)
  assert.equal(matchesLastLoginFilter('never', null, 'nunca', now), true)
  assert.equal(matchesLastLoginFilter('available', ts6d, 'nunca', now), false)

  assert.equal(matchesLastLoginFilter('available', ts6d, 'ultimos_7_dias', now), true)
  assert.equal(matchesLastLoginFilter('available', ts7dExact, 'ultimos_7_dias', now), true)
  assert.equal(matchesLastLoginFilter('available', ts15d, 'ultimos_7_dias', now), false)
  assert.equal(matchesLastLoginFilter('never', null, 'ultimos_7_dias', now), false)

  assert.equal(matchesLastLoginFilter('available', ts15d, 'ultimos_30_dias', now), true)
  assert.equal(matchesLastLoginFilter('available', ts30dExact, 'ultimos_30_dias', now), true)
  assert.equal(matchesLastLoginFilter('available', ts45d, 'ultimos_30_dias', now), false)

  assert.equal(matchesLastLoginFilter('available', ts45d, 'ultimos_90_dias', now), true)
  assert.equal(matchesLastLoginFilter('available', ts90dExact, 'ultimos_90_dias', now), true)
  assert.equal(matchesLastLoginFilter('available', ts120d, 'ultimos_90_dias', now), false)

  assert.equal(matchesLastLoginFilter('never', null, 'mas_30_dias', now), true)
  assert.equal(matchesLastLoginFilter('available', ts30dExact, 'mas_30_dias', now), true)
  assert.equal(matchesLastLoginFilter('available', ts45d, 'mas_30_dias', now), true)
  assert.equal(matchesLastLoginFilter('available', ts15d, 'mas_30_dias', now), false)
})

test('matchesProfileVisibilityFilter y matchesCardVisibilityFilter aplican todos los filtros', () => {
  assert.equal(matchesProfileVisibilityFilter('visible', 'todos'), true)
  assert.equal(matchesProfileVisibilityFilter('visible', 'visible'), true)
  assert.equal(matchesProfileVisibilityFilter('paused', 'visible'), false)
  assert.equal(matchesProfileVisibilityFilter('paused', 'no_visible'), true)
  assert.equal(matchesProfileVisibilityFilter('suspended', 'no_visible'), true)
  assert.equal(matchesProfileVisibilityFilter('visible', 'no_visible'), false)
  assert.equal(matchesProfileVisibilityFilter('paused', 'pausado'), true)
  assert.equal(matchesProfileVisibilityFilter('suspended', 'suspendido'), true)

  assert.equal(matchesCardVisibilityFilter('published', 'todos'), true)
  assert.equal(matchesCardVisibilityFilter('published', 'publicada'), true)
  assert.equal(matchesCardVisibilityFilter('not_created', 'sin_tarjeta'), true)
  assert.equal(matchesCardVisibilityFilter('draft', 'en_preparacion'), true)
  assert.equal(matchesCardVisibilityFilter('disabled', 'deshabilitada'), true)
  assert.equal(matchesCardVisibilityFilter('unavailable_profile_status', 'no_disponible_por_perfil'), true)
  assert.equal(matchesCardVisibilityFilter('error', 'error'), true)
  assert.equal(matchesCardVisibilityFilter('published', 'sin_tarjeta'), false)
})

test('sortAdminProfiles ordena por creación e ingreso colocando nunca al final en signin_old', () => {
  const items = [
    { id: 'u1', auth_created_at: '2026-10-01T10:00:00Z', last_sign_in_at: null },
    { id: 'u2', auth_created_at: '2026-10-03T10:00:00Z', last_sign_in_at: '2026-10-10T10:00:00Z' },
    { id: 'u3', auth_created_at: '2026-10-02T10:00:00Z', last_sign_in_at: '2026-10-20T10:00:00Z' },
  ]

  assert.deepEqual(
    sortAdminProfiles(items, 'created_recent').map((x) => x.id),
    ['u2', 'u3', 'u1']
  )
  assert.deepEqual(
    sortAdminProfiles(items, 'created_old').map((x) => x.id),
    ['u1', 'u3', 'u2']
  )
  assert.deepEqual(
    sortAdminProfiles(items, 'signin_recent').map((x) => x.id),
    ['u3', 'u2', 'u1']
  )
  assert.deepEqual(
    sortAdminProfiles(items, 'signin_old').map((x) => x.id),
    ['u2', 'u3', 'u1']
  )
})

test('paginateAdminProfiles maneja límites de página y tamaño', () => {
  const items = ['a', 'b', 'c', 'd', 'e']
  assert.deepEqual(paginateAdminProfiles(items, 1, 2), ['a', 'b'])
  assert.deepEqual(paginateAdminProfiles(items, 2, 2), ['c', 'd'])
  assert.deepEqual(paginateAdminProfiles(items, 3, 2), ['e'])
  assert.deepEqual(paginateAdminProfiles(items, 4, 2), [])
  assert.deepEqual(paginateAdminProfiles(items, 0, 2), ['a', 'b'])
})

test('describeProfileVisibility y describeCardVisibility devuelven etiquetas claras en español', () => {
  assert.equal(describeProfileVisibility('visible'), 'Perfil visible')
  assert.equal(describeProfileVisibility('paused'), 'Perfil pausado')
  assert.equal(describeProfileVisibility('suspended'), 'Perfil suspendido')
  assert.equal(describeProfileVisibility('other'), 'Estado no visible')

  assert.equal(describeCardVisibility('published'), 'Tarjeta publicada')
  assert.equal(describeCardVisibility('draft'), 'Tarjeta en preparación')
  assert.equal(describeCardVisibility('disabled'), 'Tarjeta deshabilitada')
  assert.equal(describeCardVisibility('unavailable_profile_status'), 'Tarjeta no visible (perfil pausado)')
  assert.equal(describeCardVisibility('error'), 'Error al consultar tarjeta')
  assert.equal(describeCardVisibility('not_created'), 'Sin tarjeta')
})

test('regresión filtro tarjetas: tarjeta publicada entra en publicada (Tarjeta visible) y queda excluida de sin_tarjeta', () => {
  const statusWithCard = classifyCardVisibility('activo', { card_key: 'k8m2p9x4w7', config: { enabled: true } })
  const statusWithoutCard = classifyCardVisibility('activo', null)

  assert.equal(statusWithCard, 'published')
  assert.equal(matchesCardVisibilityFilter(statusWithCard, 'publicada'), true)
  assert.equal(matchesCardVisibilityFilter(statusWithCard, 'sin_tarjeta'), false)

  assert.equal(statusWithoutCard, 'not_created')
  assert.equal(matchesCardVisibilityFilter(statusWithoutCard, 'sin_tarjeta'), true)
  assert.equal(matchesCardVisibilityFilter(statusWithoutCard, 'publicada'), false)
})
