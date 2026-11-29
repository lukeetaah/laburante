import { supabase } from '@/lib/supabase'
import type { ProfileWithDetails } from '@/stores/profile-store'
import { resolveProfilePhotoUrl } from '@/lib/profile-assets'
import { notifyAccountReadinessChanged } from '@/lib/account-readiness'
import { getCanonicalCardUrl, shouldShowProfileCardQr } from './digital-card-rules'

export { getCanonicalCardUrl, shouldShowProfileCardQr }

export interface DigitalCardConfig {
  enabled?: boolean
  show_photo: boolean
  show_headline: boolean
  custom_headline?: string
  show_skills: boolean
  show_bio: boolean
  show_services: boolean
  show_location: boolean
  show_zona_trabajo: boolean
  show_modality: boolean
  show_availability: boolean
  show_whatsapp: boolean
  show_phone: boolean
  show_email: boolean
  show_web: boolean
  show_instagram: boolean
  show_linkedin: boolean
  show_portfolio: boolean
  show_languages: boolean
  show_verified_badge: boolean
}

export interface PublicDigitalCardData {
  card_key: string
  slug: string
  name: string
  headline?: string | null
  photo_url?: string | null
  bio?: string | null
  provincia?: string | null
  localidad?: string | null
  zona_trabajo?: string | null
  disponibilidad?: string | null
  modalidad?: string | null
  hybrid_presencial_pct?: number | null
  hybrid_remoto_pct?: number | null
  whatsapp_verified?: boolean
  skills?: string[]
  services?: { title: string; description: string | null; precio_orientativo?: string | null }[]
  languages?: { language: string; level: string }[]
  contacts?: { type: string; value: string }[]
  contacts_locked?: boolean
  has_contacts?: boolean
}

export interface AvailableCardFields {
  hasPhoto: boolean
  hasSkills: boolean
  skillsList: string[]
  hasBio: boolean
  hasServices: boolean
  servicesCount: number
  hasLocation: boolean
  hasZonaTrabajo: boolean
  hasModality: boolean
  hasAvailability: boolean
  hasWhatsApp: boolean
  whatsAppNumber: string
  hasPhone: boolean
  phoneNumber: string
  hasEmail: boolean
  emailAddress: string
  hasWeb: boolean
  webUrl: string
  hasInstagram: boolean
  instagramHandle: string
  hasLinkedIn: boolean
  hasPortfolio: boolean
  hasLanguages: boolean
  hasVerifiedBadge: boolean
  defaultHeadline: string
}

/**
 * Inspecciona un perfil y detecta con precisión qué campos tienen datos reales.
 * Los campos vacíos NUNCA deben ofrecerse como opciones habilitadas.
 */
export function detectAvailableCardFields(profile: ProfileWithDetails | null | undefined): AvailableCardFields {
  if (!profile) {
    return {
      hasPhoto: false,
      hasSkills: false,
      skillsList: [],
      hasBio: false,
      hasServices: false,
      servicesCount: 0,
      hasLocation: false,
      hasZonaTrabajo: false,
      hasModality: false,
      hasAvailability: false,
      hasWhatsApp: false,
      whatsAppNumber: '',
      hasPhone: false,
      phoneNumber: '',
      hasEmail: false,
      emailAddress: '',
      hasWeb: false,
      webUrl: '',
      hasInstagram: false,
      instagramHandle: '',
      hasLinkedIn: false,
      hasPortfolio: false,
      hasLanguages: false,
      hasVerifiedBadge: false,
      defaultHeadline: '',
    }
  }

  const contacts = profile.contact_methods || []
  const findContact = (t: string) => contacts.find((c) => c.type === t && Boolean(c.value && c.value.trim()))

  const waContact = findContact('whatsapp')
  const phoneContact = findContact('telefono')
  const emailContact = findContact('email')
  const webContact = findContact('web')
  const igContact = findContact('instagram')
  const liContact = findContact('linkedin')
  const portfolioContact = findContact('portfolio')

  const validSkills = (profile.skills || []).map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean)
  const validServices = (profile.services || []).filter((s) => s.title && s.title.trim().length > 0)
  const validLanguages = (profile.languages || []).filter((l) => l.language && l.language.trim().length > 0)

  const defaultHeadline = validSkills[0] || (validServices[0]?.title) || ''

  return {
    hasPhoto: Boolean(profile.photo_url && profile.photo_url.trim()),
    hasSkills: validSkills.length > 0,
    skillsList: validSkills,
    hasBio: Boolean(profile.bio && profile.bio.trim()),
    hasServices: validServices.length > 0,
    servicesCount: validServices.length,
    hasLocation: Boolean(profile.localidad || profile.provincia),
    hasZonaTrabajo: Boolean(profile.zona_trabajo && profile.zona_trabajo.trim()),
    hasModality: Boolean(profile.modalidad),
    hasAvailability: Boolean(profile.disponibilidad),
    hasWhatsApp: Boolean(waContact),
    whatsAppNumber: waContact?.value || '',
    hasPhone: Boolean(phoneContact),
    phoneNumber: phoneContact?.value || '',
    hasEmail: Boolean(emailContact),
    emailAddress: emailContact?.value || '',
    hasWeb: Boolean(webContact),
    webUrl: webContact?.value || '',
    hasInstagram: Boolean(igContact),
    instagramHandle: igContact?.value || '',
    hasLinkedIn: Boolean(liContact),
    hasPortfolio: Boolean(portfolioContact),
    hasLanguages: validLanguages.length > 0,
    hasVerifiedBadge: Boolean(profile.whatsapp_verified),
    defaultHeadline,
  }
}

/**
 * Devuelve la configuración inicial recomendada activando los campos disponibles.
 */
export function getDefaultDigitalCardConfig(profile: ProfileWithDetails | null | undefined): DigitalCardConfig {
  const fields = detectAvailableCardFields(profile)
  return {
    enabled: true,
    show_photo: fields.hasPhoto,
    show_headline: Boolean(fields.defaultHeadline),
    custom_headline: fields.defaultHeadline,
    show_skills: fields.hasSkills,
    show_bio: fields.hasBio,
    show_services: fields.hasServices,
    show_location: fields.hasLocation,
    show_zona_trabajo: fields.hasZonaTrabajo,
    show_modality: fields.hasModality,
    show_availability: fields.hasAvailability,
    show_whatsapp: fields.hasWhatsApp,
    show_phone: fields.hasPhone,
    show_email: fields.hasEmail,
    show_web: fields.hasWeb,
    show_instagram: fields.hasInstagram,
    show_linkedin: fields.hasLinkedIn,
    show_portfolio: fields.hasPortfolio,
    show_languages: fields.hasLanguages,
    show_verified_badge: fields.hasVerifiedBadge,
  }
}

/**
 * Genera un card_key aleatorio, seguro y no predecible de 10 caracteres alfanuméricos.
 */
export function generateClientCardKey(): string {
  const chars = '23456789abcdefghjkmnpqrstuvwxyz' // Base32 amigable sin caracteres ambiguos (0, o, 1, l, i)
  let key = ''
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const bytes = new Uint8Array(10)
    crypto.getRandomValues(bytes)
    for (let i = 0; i < 10; i++) {
      key += chars[bytes[i] % chars.length]
    }
  } else {
    for (let i = 0; i < 10; i++) {
      key += chars[Math.floor(Math.random() * chars.length)]
    }
  }
  return key
}

/**
 * Obtiene la configuración de tarjeta digital persistida en Supabase distinguiendo
 * entre tarjeta inexistente (data: null, error: null) y error de lectura (error !== null).
 */
export async function fetchDigitalCardConfigResult(
  profileId: string
): Promise<{ data: { card_key: string; config: DigitalCardConfig } | null; error: string | null }> {
  try {
    const { data, error } = await (supabase.from('profile_cards') as any)
      .select('card_key, config')
      .eq('profile_id', profileId)
      .maybeSingle()

    if (error) {
      console.warn('No se pudo leer profile_cards desde Supabase:', error.message)
      return { data: null, error: error.message || 'No se pudo consultar el estado de tu tarjeta.' }
    }

    if (!data) return { data: null, error: null }

    return {
      data: {
        card_key: data.card_key,
        config: data.config as DigitalCardConfig,
      },
      error: null,
    }
  } catch (err: any) {
    console.warn('Excepción al consultar profile_cards:', err)
    return { data: null, error: err?.message || 'Error de conexión al consultar tu tarjeta.' }
  }
}

/**
 * Obtiene la configuración de tarjeta digital persistida en Supabase.
 */
export async function fetchDigitalCardConfig(profileId: string): Promise<{ card_key: string; config: DigitalCardConfig } | null> {
  const result = await fetchDigitalCardConfigResult(profileId)
  return result.data
}

/**
 * Guarda la configuración de la tarjeta en Supabase como fuente única de verdad.
 */
export async function saveDigitalCardConfig(
  profileId: string,
  config: DigitalCardConfig,
  existingKey?: string
): Promise<{ card_key: string; error: string | null }> {
  try {
    const cleanExistingKey = existingKey?.trim() || ''

    if (cleanExistingKey) {
      const { data, error } = await (supabase.from('profile_cards') as any)
        .update({
          config,
        })
        .eq('profile_id', profileId)
        .select('card_key')
        .maybeSingle()

      if (error) {
        return { card_key: cleanExistingKey, error: `Error al guardar en Supabase: ${error.message}` }
      }

      if (data?.card_key) {
        notifyAccountReadinessChanged()
        return { card_key: data.card_key, error: null }
      }
    }

    const { data, error } = await (supabase.from('profile_cards') as any)
      .insert({
        profile_id: profileId,
        config,
      })
      .select('card_key')
      .single()

    if (error) {
      return { card_key: cleanExistingKey, error: `Error al guardar en Supabase: ${error.message}` }
    }

    notifyAccountReadinessChanged()
    return { card_key: data?.card_key || cleanExistingKey, error: null }
  } catch (err: any) {
    return { card_key: existingKey || '', error: err.message || 'Error inesperado al persistir en Supabase.' }
  }
}

/**
 * Obtiene los datos públicos de una tarjeta digital utilizando la RPC segura con SECURITY DEFINER.
 * Si el perfil fue pausado, desactivado o eliminado, devuelve null protegiendo la privacidad.
 */
export async function fetchPublicDigitalCard(identifier: string): Promise<PublicDigitalCardData | null> {
  if (!identifier || !identifier.trim()) return null
  const cleanId = identifier.trim().toLowerCase()

  try {
    // 1. Invocar la RPC get_public_digital_card con principio de mínimo privilegio
    const { data, error } = await (supabase.rpc as any)('get_public_digital_card', {
      p_identifier: cleanId,
    })

    if (!error && data) {
      // Resolver photo_url pública o firmada
      const resolvedPhoto = data.photo_url ? await resolveProfilePhotoUrl(data.photo_url) : null
      const rawContacts = Array.isArray(data.contacts) ? data.contacts : []
      const contactsLocked = Boolean(data.contacts_locked)
      const hasContacts = Boolean(data.has_contacts) || rawContacts.length > 0

      return {
        ...data,
        photo_url: resolvedPhoto,
        contacts: contactsLocked ? [] : rawContacts,
        contacts_locked: contactsLocked,
        has_contacts: hasContacts,
      } as PublicDigitalCardData
    }

    // 2. Si la RPC devolvió null (perfil inexistente o pausado), respetamos la privacidad
    if (!error && data === null) {
      return null
    }

    // 3. Fallback de resiliencia: Si la RPC aún no fue migrada en la base de datos de prueba
    if (error && (error.code === '42883' || /function .*get_public_digital_card.* does not exist/i.test(error.message))) {
      return await fallbackFetchPublicDigitalCard(cleanId)
    }

    return null
  } catch (err) {
    console.warn('Error al obtener tarjeta digital pública:', err)
    return null
  }
}

/**
 * Fallback seguro para entornos locales/preview si la RPC get_public_digital_card todavía no fue aplicada en DB.
 * Aplica idénticos filtros de privacidad: solo perfiles activos y solo campos autorizados.
 */
async function fallbackFetchPublicDigitalCard(identifier: string): Promise<PublicDigitalCardData | null> {
  try {
    // Intentar buscar en profile_cards por card_key o buscar en public_profiles por slug
    let cardRow: any = null
    const { data: byKey } = await (supabase.from('profile_cards') as any)
      .select('profile_id, card_key, config')
      .eq('card_key', identifier)
      .maybeSingle()

    cardRow = byKey

    let profileRow: any = null
    if (cardRow) {
      const { data: p } = await (supabase.from('public_profiles') as any)
        .select('*')
        .eq('id', cardRow.profile_id)
        .maybeSingle()
      profileRow = p
    } else {
      const { data: p } = await (supabase.from('public_profiles') as any)
        .select('*')
        .eq('slug', identifier)
        .maybeSingle()
      profileRow = p
      if (profileRow) {
        const { data: c } = await (supabase.from('profile_cards') as any)
          .select('profile_id, card_key, config')
          .eq('profile_id', profileRow.id)
          .maybeSingle()
        cardRow = c
      }
    }

    if (!profileRow || !cardRow) return null
    if (profileRow.intent === 'buscar') return null

    const config: DigitalCardConfig = cardRow.config || getDefaultDigitalCardConfig(profileRow)
    if (config.enabled === false) return null
    const cardKey = cardRow.card_key || profileRow.slug

    // Obtener habilidades si están autorizadas
    let skills: string[] = []
    if (config.show_skills) {
      const { data: sData } = await (supabase.from('public_profile_skills') as any)
        .select('name')
        .eq('profile_id', profileRow.id)
      skills = (sData || []).map((s: any) => s.name)
    }

    // Obtener servicios si están autorizados
    let services: any[] = []
    if (config.show_services) {
      const { data: svData } = await (supabase.from('public_profile_services') as any)
        .select('title, description, precio_orientativo')
        .eq('profile_id', profileRow.id)
      services = svData || []
    }

    // Obtener contactos autorizados tanto en config como con is_public = true en public_profile_contacts
    const { data: cData } = await (supabase.from('public_profile_contacts') as any)
      .select('type, value, is_public')
      .eq('profile_id', profileRow.id)
      .eq('is_public', true)

    const contacts = (cData || []).filter((c: any) => {
      if (c.is_public !== true) return false
      if (c.type === 'whatsapp') return config.show_whatsapp
      if (c.type === 'telefono') return config.show_phone
      if (c.type === 'email') return config.show_email
      if (c.type === 'web') return config.show_web
      if (c.type === 'instagram') return config.show_instagram
      if (c.type === 'linkedin') return config.show_linkedin
      if (c.type === 'portfolio') return config.show_portfolio
      return false
    })

    const resolvedPhoto = config.show_photo && profileRow.photo_url
      ? await resolveProfilePhotoUrl(profileRow.photo_url)
      : null

    return {
      card_key: cardKey,
      slug: profileRow.slug,
      name: profileRow.name,
      photo_url: resolvedPhoto,
      headline: config.show_headline ? config.custom_headline || skills[0] : null,
      bio: config.show_bio ? profileRow.bio : null,
      provincia: config.show_location ? profileRow.provincia : null,
      localidad: config.show_location ? profileRow.localidad : null,
      zona_trabajo: config.show_zona_trabajo ? profileRow.zona_trabajo : null,
      disponibilidad: config.show_availability ? profileRow.disponibilidad : null,
      modalidad: config.show_modality ? profileRow.modalidad : null,
      hybrid_presencial_pct: config.show_modality ? profileRow.hybrid_presencial_pct : null,
      hybrid_remoto_pct: config.show_modality ? profileRow.hybrid_remoto_pct : null,
      whatsapp_verified: config.show_verified_badge ? Boolean(profileRow.whatsapp_verified) : false,
      skills,
      services,
      contacts,
      contacts_locked: false,
      has_contacts: contacts.length > 0,
    }
  } catch (e) {
    console.warn('Fallback public card fetch failed:', e)
    return null
  }
}

/**
 * Construye el enlace oficial de WhatsApp para compartir la tarjeta según la especificación:
 * https://wa.me/?text=...
 */
export function getCardWhatsAppShareUrl(name: string, profession: string | null | undefined, cardUrl: string): string {
  const lines: string[] = [
    '¡Hola! Te comparto mi tarjeta de LABURANTE, donde podés conocer mi trabajo y encontrar mis datos de contacto.',
    '',
    name,
  ]

  if (profession && profession.trim()) {
    lines.push(profession.trim())
  }

  lines.push('')
  lines.push('Conocé mi tarjeta acá:')
  lines.push(cardUrl)

  const message = lines.join('\n')
  return `https://wa.me/?text=${encodeURIComponent(message)}`
}

export interface DigitalCardDailyViewPoint {
  date: string
  views: number
}

export interface DigitalCardStats {
  total_views: number
  views_last_30_days: number
  views_last_7_days: number
  daily: DigitalCardDailyViewPoint[]
}

export interface AdminDigitalCardTopProfile {
  profile_id: string
  name: string
  slug: string
  card_key: string | null
  total_views: number
  views_last_30_days: number
}

export interface AdminDigitalCardProfileStats {
  profile_id: string
  total_views: number
  views_last_30_days: number
}

export interface AdminDigitalCardStats {
  total_views: number
  views_last_30_days: number
  cards_with_views: number
  top_profiles: AdminDigitalCardTopProfile[]
  by_profile: AdminDigitalCardProfileStats[]
}

/**
 * Obtiene en una única llamada por lote las referencias públicas mínimas (profile_id, card_key)
 * para mostrar códigos QR en resultados de búsqueda sin exponer configuraciones privadas.
 */
export async function fetchPublicDigitalCardKeysByProfileIds(
  profileIds: string[]
): Promise<Map<string, string>> {
  const uniqueIds = Array.from(new Set(profileIds.filter(Boolean)))
  const result = new Map<string, string>()
  if (!uniqueIds.length) return result

  try {
    const { data, error } = await (supabase.rpc as any)('get_public_digital_card_keys', {
      p_profile_ids: uniqueIds.slice(0, 200),
    })

    if (error || !Array.isArray(data)) {
      return result
    }

    for (const row of data) {
      if (row?.profile_id && row?.card_key) {
        result.set(String(row.profile_id), String(row.card_key))
      }
    }
  } catch {
    // Degradación silenciosa: la búsqueda sigue funcionando sin QR si la RPC no está disponible
  }

  return result
}

const CARD_VIEW_STORAGE_PREFIX = 'laburante:card-view:'

function getOrCreateEphemeralViewerToken(): string {
  if (typeof window === 'undefined') return ''
  try {
    const key = 'laburante:card-viewer-session'
    let token = window.sessionStorage.getItem(key)
    if (!token) {
      token = typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
      window.sessionStorage.setItem(key, token)
    }
    return token
  } catch {
    return ''
  }
}

/**
 * Registra una visualización real de la tarjeta digital pública a través de la Edge Function
 * controlada, con deduplicación local por sesión y servidor por ventana temporal.
 */
export async function recordDigitalCardView(identifier: string, cardKey?: string): Promise<boolean> {
  const cleanId = (cardKey || identifier || '').trim().toLowerCase()
  if (!cleanId || typeof window === 'undefined') return false

  try {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      return false
    }

    const storageKey = `${CARD_VIEW_STORAGE_PREFIX}${cleanId}`
    if (window.sessionStorage.getItem(storageKey)) {
      return false
    }

    const viewerToken = getOrCreateEphemeralViewerToken()
    const { data, error } = await supabase.functions.invoke('record-card-view', {
      body: {
        identifier: cleanId,
        viewer_token: viewerToken,
      },
    })

    if (!error) {
      window.sessionStorage.setItem(storageKey, String(Date.now()))
      return Boolean((data as any)?.recorded)
    }
  } catch {
    // Nunca interrumpir la experiencia de lectura de la tarjeta si falla la telemetría
  }

  return false
}

/**
 * Consulta las estadísticas agregadas de visualizaciones del trabajador autenticado (auth.uid()).
 */
export async function fetchMyDigitalCardStats(): Promise<{ data: DigitalCardStats | null; error: string | null }> {
  try {
    const { data, error } = await (supabase.rpc as any)('get_my_digital_card_stats')
    if (error) {
      return { data: null, error: error.message || 'No se pudieron consultar las visualizaciones.' }
    }
    return {
      data: {
        total_views: Number(data?.total_views || 0),
        views_last_30_days: Number(data?.views_last_30_days || 0),
        views_last_7_days: Number(data?.views_last_7_days || 0),
        daily: Array.isArray(data?.daily)
          ? data.daily.map((d: any) => ({ date: String(d.date), views: Number(d.views || 0) }))
          : [],
      },
      error: null,
    }
  } catch (err: any) {
    return { data: null, error: err?.message || 'No se pudieron consultar las visualizaciones.' }
  }
}

/**
 * Consulta las estadísticas agregadas globales de tarjetas digitales para el panel administrativo.
 */
export async function fetchAdminDigitalCardStats(
  limit = 10
): Promise<{ data: AdminDigitalCardStats | null; error: string | null }> {
  try {
    const { data, error } = await (supabase.rpc as any)('get_admin_digital_card_stats', {
      p_limit: limit,
    })
    if (error) {
      return { data: null, error: error.message || 'No se pudieron consultar las visualizaciones globales.' }
    }
    return {
      data: {
        total_views: Number(data?.total_views || 0),
        views_last_30_days: Number(data?.views_last_30_days || 0),
        cards_with_views: Number(data?.cards_with_views || 0),
        top_profiles: Array.isArray(data?.top_profiles) ? data.top_profiles : [],
        by_profile: Array.isArray(data?.by_profile) ? data.by_profile : [],
      },
      error: null,
    }
  } catch (err: any) {
    return { data: null, error: err?.message || 'No se pudieron consultar las visualizaciones globales.' }
  }
}
