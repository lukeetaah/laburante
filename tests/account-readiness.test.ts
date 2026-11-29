import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { computeAccountReadiness } from '../src/lib/account-readiness.ts'

const activeProfileBase = {
  id: 'user-1',
  slug: 'lucas-correa-3983',
  name: 'Lucas Correa',
  status: 'activo',
  whatsapp_verified: false,
  contact_methods: [{ type: 'whatsapp', value: '+54 9 11 5555-1234' }],
}

const publishedCardRecord = {
  card_key: 'k8m2p9x4w7',
  config: { enabled: true },
}

test('1. WhatsApp pendiente + tarjeta pendiente = 0%', () => {
  const res = computeAccountReadiness(activeProfileBase, null, null)
  assert.equal(res.whatsappStatus, 'pending')
  assert.equal(res.cardStatus, 'pending')
  assert.equal(res.completedCount, 0)
  assert.equal(res.percentage, 0)
  assert.equal(res.isReady, false)
})

test('2. WhatsApp verificado + tarjeta pendiente = 50%', () => {
  const res = computeAccountReadiness(
    { ...activeProfileBase, whatsapp_verified: true },
    null,
    null
  )
  assert.equal(res.whatsappStatus, 'verified')
  assert.equal(res.cardStatus, 'pending')
  assert.equal(res.completedCount, 1)
  assert.equal(res.percentage, 50)
  assert.equal(res.isReady, false)
})

test('3. WhatsApp pendiente + tarjeta publicada = 50%', () => {
  const res = computeAccountReadiness(activeProfileBase, publishedCardRecord, null)
  assert.equal(res.whatsappStatus, 'pending')
  assert.equal(res.cardStatus, 'published')
  assert.equal(res.completedCount, 1)
  assert.equal(res.percentage, 50)
  assert.equal(res.isReady, false)
})

test('4. WhatsApp verificado + tarjeta publicada = 100%', () => {
  const res = computeAccountReadiness(
    { ...activeProfileBase, whatsapp_verified: true },
    publishedCardRecord,
    null
  )
  assert.equal(res.whatsappStatus, 'verified')
  assert.equal(res.cardStatus, 'published')
  assert.equal(res.completedCount, 2)
  assert.equal(res.percentage, 100)
  assert.equal(res.isReady, true)
  assert.equal(res.cardUrlPath, '/t/lucas-correa-3983')
})

test('5. Tarjeta guardada como borrador/pausada o perfil pausado no equivale a tarjeta publicada', () => {
  const pausedCard = computeAccountReadiness(
    { ...activeProfileBase, whatsapp_verified: true },
    { card_key: 'k8m2p9x4w7', config: { enabled: false } },
    null
  )
  assert.equal(pausedCard.cardStatus, 'in_preparation')
  assert.equal(pausedCard.cardPublished, false)
  assert.equal(pausedCard.cardInPreparation, true)
  assert.equal(pausedCard.percentage, 50)
  assert.equal(pausedCard.isReady, false)

  const pausedProfile = computeAccountReadiness(
    { ...activeProfileBase, status: 'pausado', whatsapp_verified: true },
    publishedCardRecord,
    null
  )
  assert.equal(pausedProfile.cardStatus, 'in_preparation')
  assert.equal(pausedProfile.cardPublished, false)
  assert.equal(pausedProfile.percentage, 50)
  assert.equal(pausedProfile.isReady, false)
})

test('6. Un número cargado o una solicitud abierta no equivalen a WhatsApp verificado', () => {
  const loadedOnly = computeAccountReadiness(activeProfileBase, publishedCardRecord, null)
  assert.equal(loadedOnly.whatsappPhone, '+54 9 11 5555-1234')
  assert.equal(loadedOnly.whatsappVerified, false)
  assert.equal(loadedOnly.whatsappStatus, 'pending')
  assert.equal(loadedOnly.percentage, 50)

  const futureExpiry = new Date(Date.now() + 60 * 60 * 1000).toISOString()
  const inProgress = computeAccountReadiness(activeProfileBase, publishedCardRecord, {
    status: 'pendiente',
    expires_at: futureExpiry,
  })
  assert.equal(inProgress.whatsappVerified, false)
  assert.equal(inProgress.whatsappInProgress, true)
  assert.equal(inProgress.whatsappStatus, 'in_progress')
  assert.equal(inProgress.percentage, 50)

  const expired = computeAccountReadiness(activeProfileBase, publishedCardRecord, {
    status: 'pendiente',
    expires_at: new Date(Date.now() - 60 * 1000).toISOString(),
  })
  assert.equal(expired.whatsappStatus, 'pending')
  assert.equal(expired.whatsappInProgress, false)
})

test('7. Estado cargando nunca devuelve falsamente 0% ni 100%', () => {
  const loadingState = computeAccountReadiness(null, null, null, { loading: true })
  assert.equal(loadingState.loading, true)
  assert.equal(loadingState.percentage, null)
  assert.equal(loadingState.whatsappStatus, null)
  assert.equal(loadingState.cardStatus, null)
  assert.equal(loadingState.isReady, false)
})

test('8. Error de red/lectura nunca genera falsos estados de completitud', () => {
  const errorState = computeAccountReadiness(
    { ...activeProfileBase, whatsapp_verified: true },
    null,
    null,
    { cardFetchError: 'Network error' }
  )
  assert.equal(errorState.error, 'Network error')
  assert.equal(errorState.percentage, null)
  assert.equal(errorState.cardStatus, null)
  assert.equal(errorState.isReady, false)
})

test('9. Independencia: 100% de puesta a punto sin depender de campos opcionales ni bio del perfil', () => {
  // Perfil sin bio, sin foto, sin skills y sin disponibilidad, pero con WhatsApp verificado y tarjeta publicada
  const minimalVerifiedReady = computeAccountReadiness(
    {
      id: 'user-2',
      slug: 'maria-gomez-1020',
      name: 'María Gómez',
      status: 'activo',
      whatsapp_verified: true,
      contact_methods: [{ type: 'whatsapp', value: '+54 9 11 4444-0000' }],
    },
    publishedCardRecord,
    null
  )
  assert.equal(minimalVerifiedReady.percentage, 100)
  assert.equal(minimalVerifiedReady.isReady, true)

  // Perfil con todos los datos cargados pero sin WhatsApp verificado ni tarjeta publicada = 0% puesta a punto
  const fullDataNotReady = computeAccountReadiness(
    {
      ...activeProfileBase,
      whatsapp_verified: false,
    },
    null,
    null
  )
  assert.equal(fullDataNotReady.percentage, 0)
  assert.equal(fullDataNotReady.isReady, false)
})

test('10. ProfileCompletionCard separa puesta a punto (AccountReadinessCard) de completitud de datos (getProfileCompletion)', () => {
  const source = fs.readFileSync(
    new URL('../src/components/profile/ProfileCompletionCard.tsx', import.meta.url),
    'utf8'
  )
  assert.ok(source.includes('AccountReadinessCard'), 'Debe renderizar AccountReadinessCard')
  assert.ok(source.includes('getProfileCompletion'), 'Debe usar getProfileCompletion para datos del perfil')
  assert.ok(
    source.includes('Completitud de datos del perfil'),
    'Debe etiquetar claramente la completitud de datos por separado'
  )
  assert.equal(
    source.includes('readiness.isReady && isProfileDataComplete'),
    false,
    'No debe condicionar el 100% de puesta a punto a isProfileDataComplete'
  )
})

test('11. Caso equivalente Gabriela: perfil con datos completos al 100% pero sin tarjeta publicada queda en 50% (con WhatsApp) o 0% (sin WhatsApp)', () => {
  const fullProfileWithoutCard = {
    id: 'gabriela-equiv',
    slug: 'gabriela-equiv-1234',
    name: 'Gabriela Guardamagni',
    bio: 'Profesional con experiencia comprobable en administración y gestión.',
    provincia: 'Córdoba',
    localidad: 'Córdoba Capital',
    modalidad: 'presencial',
    disponibilidad: 'full_time',
    photo_url: 'https://example.com/photo.jpg',
    skills: [{ name: 'Administración' }],
    services: [{ title: 'Gestión administrativa' }],
    status: 'activo',
    whatsapp_verified: true,
    contact_methods: [{ type: 'whatsapp', value: '+54 9 351 555-0000' }],
  }

  const readinessWithWhatsAppOnly = computeAccountReadiness(fullProfileWithoutCard, null, null)
  assert.equal(readinessWithWhatsAppOnly.whatsappVerified, true)
  assert.equal(readinessWithWhatsAppOnly.cardPublished, false)
  assert.equal(readinessWithWhatsAppOnly.percentage, 50)
  assert.equal(readinessWithWhatsAppOnly.isReady, false)

  const readinessWithoutBoth = computeAccountReadiness(
    { ...fullProfileWithoutCard, whatsapp_verified: false },
    null,
    null
  )
  assert.equal(readinessWithoutBoth.percentage, 0)
  assert.equal(readinessWithoutBoth.isReady, false)
})

test('12. Regresión WhatsAppVerificationModal y AccountReadinessCard: evita reinicios de Preparando y desmontaje durante loading', () => {
  const modalSource = fs.readFileSync(
    new URL('../src/components/profile/WhatsAppVerificationModal.tsx', import.meta.url),
    'utf8'
  )
  const cardSource = fs.readFileSync(
    new URL('../src/components/profile/AccountReadinessCard.tsx', import.meta.url),
    'utf8'
  )

  assert.ok(
    modalSource.includes('initializedSessionRef'),
    'El modal debe memorizar la sesión inicializada para no reiniciar Preparando ante re-renders'
  )
  assert.ok(
    modalSource.includes('Tu número: {phone}'),
    'El modal debe mostrar de inmediato el número a verificar para mayor transparencia'
  )
  assert.ok(
    cardSource.includes('internalModalNode') && cardSource.includes('if (readiness.loading)'),
    'AccountReadinessCard debe mantener montado internalModalNode aun en estado loading'
  )
})

test('13. Cuentas de solo búsqueda (buscar): sin QR, sin Público/Oculto, sin Puesta a punto y sin doble numerado en AccountReadinessCard', () => {
  const readinessCard = fs.readFileSync(
    new URL('../src/components/profile/AccountReadinessCard.tsx', import.meta.url),
    'utf8'
  )
  const readinessHook = fs.readFileSync(
    new URL('../src/hooks/useAccountReadiness.ts', import.meta.url),
    'utf8'
  )
  const createProfile = fs.readFileSync(
    new URL('../src/pages/CreateProfile.tsx', import.meta.url),
    'utf8'
  )
  const profilePage = fs.readFileSync(
    new URL('../src/pages/ProfilePage.tsx', import.meta.url),
    'utf8'
  )

  assert.equal(
    readinessCard.includes('de {readiness.totalSteps} pasos'),
    false,
    'AccountReadinessCard no debe mostrar doble numeración (0% y 0 de 2 pasos)'
  )
  assert.ok(
    readinessHook.includes("resolvedIntent === 'buscar'"),
    'useAccountReadiness debe marcar applicable=false para cuentas de solo búsqueda'
  )
  assert.ok(
    createProfile.includes('isSeekerOnly') && createProfile.includes('!isEditing && !isSeekerOnly'),
    'CreateProfile debe ocultar el opt-in de QR y desactivar Público/Privado para cuentas buscar'
  )
  assert.ok(
    profilePage.includes('!isSeekerOnly') && profilePage.includes('modo Búsqueda'),
    'ProfilePage debe ocultar QR y mostrar el modo Búsqueda claro'
  )
})

