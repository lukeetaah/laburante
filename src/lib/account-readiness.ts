export type WhatsAppReadinessStatus = 'pending' | 'in_progress' | 'verified'
export type DigitalCardReadinessStatus = 'pending' | 'in_preparation' | 'published'

function isRequestExpired(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return false
  const expiryTime = new Date(expiresAt).getTime()
  if (Number.isNaN(expiryTime)) return false
  return Date.now() > expiryTime
}

export interface ReadinessProfileInput {
  id?: string | null
  slug?: string | null
  name?: string | null
  status?: string | null
  whatsapp_verified?: boolean | null
  contact_methods?: Array<{ type?: string | null; value?: string | null }> | null
}

export interface ReadinessCardRecordInput {
  card_key?: string | null
  config?: { enabled?: boolean } | null
}

export interface ReadinessWhatsAppRequestInput {
  status?: string | null
  expires_at?: string | null
}

export interface ComputeAccountReadinessOptions {
  loading?: boolean
  cardFetchError?: string | null
}

export interface AccountReadinessState {
  loading: boolean
  error: string | null
  hasProfile: boolean
  profileStatus: string | null
  whatsappStatus: WhatsAppReadinessStatus | null
  whatsappVerified: boolean
  whatsappInProgress: boolean
  whatsappPhone: string | null
  cardStatus: DigitalCardReadinessStatus | null
  cardPublished: boolean
  cardInPreparation: boolean
  cardUrlPath: string | null
  completedCount: number
  totalSteps: 2
  percentage: 0 | 50 | 100 | null
  isReady: boolean
}

export const ACCOUNT_READINESS_EVENT = 'laburante:readiness-changed'

export function notifyAccountReadinessChanged(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(ACCOUNT_READINESS_EVENT))
  }
}

export function extractWhatsAppPhone(
  contactMethods?: Array<{ type?: string | null; value?: string | null }> | null
): string | null {
  if (!Array.isArray(contactMethods)) return null
  const wa = contactMethods.find((c) => c?.type === 'whatsapp' && Boolean(c.value && String(c.value).trim()))
  if (wa?.value) return String(wa.value).trim()
  const phone = contactMethods.find((c) => c?.type === 'telefono' && Boolean(c.value && String(c.value).trim()))
  return phone?.value ? String(phone.value).trim() : null
}

/**
 * Fuente única de verdad para calcular el estado de puesta a punto de la cuenta:
 * Requisitos obligatorios:
 * 1. WhatsApp verificado (persistido en profiles.whatsapp_verified === true)
 * 2. Tarjeta LABURANTE creada y publicada (persistida en profile_cards con config.enabled !== false y perfil activo)
 *
 * Nunca devuelve 0% ni 100% mientras está cargando o si ocurrió un error de lectura.
 */
export function computeAccountReadiness(
  profile: ReadinessProfileInput | null | undefined,
  cardRecord: ReadinessCardRecordInput | null | undefined,
  pendingWaRequest?: ReadinessWhatsAppRequestInput | null,
  options?: ComputeAccountReadinessOptions
): AccountReadinessState {
  const hasProfile = Boolean(profile?.id)
  const profileStatus = profile?.status ?? null
  const whatsappPhone = extractWhatsAppPhone(profile?.contact_methods)
  const cardUrlPath = profile?.slug ? `/t/${encodeURIComponent(profile.slug)}` : null

  if (options?.loading) {
    return {
      loading: true,
      error: null,
      hasProfile,
      profileStatus,
      whatsappStatus: null,
      whatsappVerified: false,
      whatsappInProgress: false,
      whatsappPhone,
      cardStatus: null,
      cardPublished: false,
      cardInPreparation: false,
      cardUrlPath,
      completedCount: 0,
      totalSteps: 2,
      percentage: null,
      isReady: false,
    }
  }

  // WhatsApp: exclusivamente verified cuando está persistido en el perfil
  const whatsappVerified = profile?.whatsapp_verified === true
  const whatsappInProgress =
    !whatsappVerified &&
    pendingWaRequest?.status === 'pendiente' &&
    !isRequestExpired(pendingWaRequest?.expires_at)

  const whatsappStatus: WhatsAppReadinessStatus = whatsappVerified
    ? 'verified'
    : whatsappInProgress
    ? 'in_progress'
    : 'pending'

  if (options?.cardFetchError) {
    return {
      loading: false,
      error: options.cardFetchError,
      hasProfile,
      profileStatus,
      whatsappStatus,
      whatsappVerified,
      whatsappInProgress,
      whatsappPhone,
      cardStatus: null,
      cardPublished: false,
      cardInPreparation: false,
      cardUrlPath,
      completedCount: whatsappVerified ? 1 : 0,
      totalSteps: 2,
      percentage: null,
      isReady: false,
    }
  }

  // Tarjeta LABURANTE: publicada únicamente si existe en DB, está habilitada y el perfil está activo
  const hasSavedCardRecord = Boolean(
    cardRecord && ((cardRecord.card_key && cardRecord.card_key.trim().length > 0) || cardRecord.config)
  )
  const isCardEnabled = cardRecord?.config?.enabled !== false
  const isProfileActive = profile?.status === 'activo'

  const cardPublished = Boolean(
    hasProfile &&
      isProfileActive &&
      cardRecord?.card_key &&
      cardRecord.card_key.trim().length > 0 &&
      isCardEnabled
  )
  const cardInPreparation = !cardPublished && hasSavedCardRecord
  const cardStatus: DigitalCardReadinessStatus = cardPublished
    ? 'published'
    : cardInPreparation
    ? 'in_preparation'
    : 'pending'

  const completedCount = (whatsappVerified ? 1 : 0) + (cardPublished ? 1 : 0)
  const percentage: 0 | 50 | 100 = completedCount === 2 ? 100 : completedCount === 1 ? 50 : 0

  return {
    loading: false,
    error: null,
    hasProfile,
    profileStatus,
    whatsappStatus,
    whatsappVerified,
    whatsappInProgress,
    whatsappPhone,
    cardStatus,
    cardPublished,
    cardInPreparation,
    cardUrlPath,
    completedCount,
    totalSteps: 2,
    percentage,
    isReady: completedCount === 2,
  }
}
