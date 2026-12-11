import { create } from 'zustand'
import { supabase } from '@/lib/supabase'
import type { WhatsAppVerificationRequest } from '@/lib/database.types'
import { interpretSearch, normalizeSearchText } from '@/lib/search-intent'
import { CATEGORIES } from '@/data/categories'
import type { WorkModality } from '@/lib/profile-format'
import { dedupeContactMethods } from '@/lib/contact-methods'
import { addAppBreadcrumb, captureAppError } from '@/lib/sentry'
import { getOperationalSettings } from '@/lib/operational-settings'
import { isProviderProfile, normalizeProfileIntent, type ProfileIntent } from '@/lib/profile-publication'
import { resolveProfilePhotoUrl } from '@/lib/profile-assets'
import { hasValidProfileLocation, normalizeProfileLocation } from '@/lib/profile-location'
import {
  categoryWorkTerms,
  categorySearchTerms,
  expandSearchTermVariants,
  isCatalogSearch,
  matchesCategoryDocument,
  matchesSearchDocument,
  searchTermVariants,
  scoreSearchDocument,
} from '@/lib/search-matching'
import {
  generateWhatsAppReference,
  isVerificationRequestExpired,
  calculateExpirationDate,
} from '@/lib/whatsapp-reference'
import { fetchPublicDigitalCardKeysByProfileIds } from '@/lib/digital-card'

export interface ProfileWithDetails {
  id: string
  name: string
  slug: string
  photo_url: string | null
  account_type?: 'persona' | 'empresa'
  intent?: ProfileIntent | null
  company_plan?: 'gratis' | 'pago'
  resume_url?: string | null
  resume_name?: string | null
  has_resume?: boolean
  bio: string | null
  provincia: string
  localidad: string
  zona_trabajo: string | null
  disponibilidad: 'disponible' | 'ocupado' | 'no_disponible'
  modalidad: WorkModality
  hybrid_presencial_pct?: number | null
  hybrid_remoto_pct?: number | null
  status: 'activo' | 'oculto' | 'suspendido' | 'eliminado'
  public_card_key?: string | null
  whatsapp_verified?: boolean
  whatsapp_verified_at?: string | null
  notify_whatsapp?: boolean
  created_at: string
  updated_at?: string
  review_average?: number
  review_count?: number
  categories?: string[]
  skills?: string[]
  services?: { title: string; description: string | null; precio_orientativo?: string | null }[]
  contact_methods?: {
    id?: string
    type: 'whatsapp' | 'telefono' | 'email' | 'instagram' | 'linkedin' | 'web' | 'portfolio' | string
    value: string
    is_public: boolean
  }[]
  recommendations?: {
    id: string
    from_user_id?: string | null
    from_name: string
    text: string
    context: string | null
    rating?: number
    job_request_id?: string | null
    date?: string
    created_at?: string
    status?: 'pendiente' | 'visible' | 'oculto' | 'reportado' | 'caducada'
  }[]
  languages?: { language: string; level: 'basico' | 'intermedio' | 'avanzado' | 'bilingue' | 'nativo'; is_public: boolean }[]
}

export interface ReviewableJob {
  id: string
  title: string
  created_at: string
}

export interface AccountDeletionRecord {
  id: string
  user_id?: string | null
  user_email?: string | null
  profile_name: string
  profile_slug: string
  reason: string
  explanation: string
  created_at: string
}

interface ProfileState {
  profiles: ProfileWithDetails[]
  currentProfile: ProfileWithDetails | null
  myProfile: ProfileWithDetails | null
  loading: boolean
  fetchProfiles: (filters?: {
    query?: string
    category?: string
    provincia?: string
    localidad?: string
    modalidad?: string
  }) => Promise<void>
  fetchProfileBySlug: (slug: string) => Promise<ProfileWithDetails | null>
  fetchMyProfile: () => Promise<ProfileWithDetails | null>
  createProfile: (profileData: any) => Promise<{ error: string | null; slug?: string }>
  updateProfileVisibility: (profileId: string, status: 'activo' | 'oculto') => Promise<{ error: string | null }>
  verifyWhatsApp: (profileId: string, phone: string, code: string) => Promise<{ error: string | null; success?: boolean }>
  requestWhatsAppVerification: (
    profileId: string,
    profileName: string,
    profileSlug: string,
    phoneDeclared: string
  ) => Promise<{ error: string | null; code?: string; officialPhone: string; requestId?: string; alreadyPending?: boolean }>
  fetchPendingWhatsAppVerifications: () => Promise<WhatsAppVerificationRequest[]>
  adminApproveWhatsAppVerification: (
    requestId: string,
    code: string
  ) => Promise<{ error: string | null }>
  adminRejectWhatsAppVerification: (
    requestId: string
  ) => Promise<{ error: string | null }>
  fetchUnconfirmedRegistrations: (filter?: 'todos' | 'verificados' | 'esperando') => Promise<any[]>
  adminResendUserVerification: (targetUserId: string) => Promise<{ success?: boolean; error?: string; remainingSeconds?: number }>
  adminTriggerRemindersBatch: () => Promise<{ ok?: boolean; error?: string; sent?: number; skipped?: number; total_candidates?: number }>
  adminCleanupAbandonedAccounts: (dryRun?: boolean) => Promise<{ error: string | null; results?: any[] }>
  deleteAccount: (profileId: string, payload: { reason: string; explanation: string; userEmail?: string }) => Promise<{ error: string | null; success?: boolean }>
  fetchAccountDeletions: () => Promise<AccountDeletionRecord[]>
  fetchReviewableJobs: (profileId: string) => Promise<ReviewableJob[]>
  submitRecommendation: (profileId: string, data: { job_request_id: string; rating: number; text: string; context?: string }) => Promise<{ error: string | null }>
  updateRecommendation: (recommendationId: string, data: { text: string; context?: string }) => Promise<{ error: string | null }>
  moderateRecommendation: (recommendationId: string, status: 'visible' | 'oculto') => Promise<{ error: string | null }>
  deleteRecommendation: (recommendationId: string) => Promise<{ error: string | null }>
  submitReport: (profileId: string, reason: string, description: string, jobRequestId?: string) => Promise<{ error: string | null }>
  updateMyIntent: (intent: ProfileIntent) => Promise<{ error: string | null }>
}

const VERIFIED_WA_KEY = 'laburante_v2_verified_wa'
const DELETIONS_KEY = 'laburante_v2_account_deletions'

function getLocalVerifiedWA(): Record<string, { phone: string; at: string }> {
  try {
    const raw = localStorage.getItem(VERIFIED_WA_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function saveLocalVerifiedWA(data: Record<string, { phone: string; at: string }>) {
  try {
    localStorage.setItem(VERIFIED_WA_KEY, JSON.stringify(data))
  } catch {}
}

function getLocalDeletions(): AccountDeletionRecord[] {
  try {
    const raw = localStorage.getItem(DELETIONS_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function saveLocalDeletions(data: AccountDeletionRecord[]) {
  try {
    localStorage.setItem(DELETIONS_KEY, JSON.stringify(data))
  } catch {}
}

const WA_REQUESTS_KEY = 'laburante_v2_wa_verification_requests'
const HYBRID_COLUMN_MISSING_RE = /hybrid_(presencial|remoto)_pct|column .* does not exist|Could not find .*hybrid_/i
const PROFILE_INTENT_COLUMN_MISSING_RE = /column .*intent.*does not exist|Could not find .*intent.*column|schema cache.*intent/i

function getLocalWARequests(): WhatsAppVerificationRequest[] {
  try {
    const raw = localStorage.getItem(WA_REQUESTS_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function saveLocalWARequests(data: WhatsAppVerificationRequest[]) {
  try {
    localStorage.setItem(WA_REQUESTS_KEY, JSON.stringify(data))
  } catch {}
}

function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

function withoutHybridPercentages(payload: any) {
  const { hybrid_presencial_pct, hybrid_remoto_pct, ...rest } = payload
  return rest
}

function withoutProfileIntent(payload: any) {
  const { intent, ...rest } = payload
  return rest
}

function shuffleProfiles<T>(items: T[]) {
  const shuffled = [...items]
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1))
    ;[shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]]
  }
  return shuffled
}

async function replaceProfileLanguages(profileId: string, languages: any[]) {
  const uniqueRows = Array.from(new Map((languages || [])
    .map((entry: any) => ({
      profile_id: profileId,
      language: String(entry.language || '').trim(),
      level: entry.level,
      is_public: entry.is_public !== false,
    }))
    .filter((entry: any) => entry.language)
    .map((entry: any) => [entry.language.toLocaleLowerCase(), entry])).values())

  if (uniqueRows.some((entry: any) => entry.language.length < 2 || entry.language.length > 40)) {
    throw new Error('Cada idioma debe tener entre 2 y 40 caracteres.')
  }

  const { data: previousLanguages, error: previousLanguagesError } = await (supabase.from('profile_languages') as any)
    .select('language')
    .eq('profile_id', profileId)
  if (previousLanguagesError) throw new Error(previousLanguagesError.message)

  if (uniqueRows.length) {
    const { error: languageError } = await (supabase.from('profile_languages') as any)
      .upsert(uniqueRows, { onConflict: 'profile_id,language' })
    if (languageError) throw new Error(languageError.message)
  }

  const desiredLanguages = new Set(uniqueRows.map((entry: any) => entry.language))
  const staleLanguages = (previousLanguages || []).map((entry: any) => entry.language).filter((language: string) => !desiredLanguages.has(language))
  if (staleLanguages.length) {
    const { error: deleteLanguagesError } = await (supabase.from('profile_languages') as any)
      .delete()
      .eq('profile_id', profileId)
      .in('language', staleLanguages)
    if (deleteLanguagesError) throw new Error(deleteLanguagesError.message)
  }
}

async function reconcileContactMethods(
  userId: string,
  desiredMethods: any[],
  isWhatsAppVerified: boolean
): Promise<{ error: string | null; whatsappNumberChanged?: boolean }> {
  try {
    const { data: existingRows, error: fetchErr } = await (supabase.from('contact_methods') as any)
      .select('id, type, value, is_public')
      .eq('profile_id', userId)

    if (fetchErr) {
      return { error: `Error al leer medios de contacto actuales: ${fetchErr.message}` }
    }

    const existing: Array<{ id: string; type: string; value: string; is_public: boolean }> = existingRows || []
    const verifiedRow = isWhatsAppVerified ? existing.find((r) => r.type === 'whatsapp') : null

    const sanitizedDesired = dedupeContactMethods(desiredMethods || []).filter(
      (c: any) => Boolean(c?.value && String(c.value).trim())
    )

    let whatsappNumberChanged = false

    if (verifiedRow) {
      const desiredWa = sanitizedDesired.find((c: any) => c.type === 'whatsapp')
      const cleanVerified = verifiedRow.value.replace(/\D/g, '')
      const cleanDesired = desiredWa?.value?.replace(/\D/g, '')

      if (cleanDesired && cleanDesired !== cleanVerified) {
        whatsappNumberChanged = true
      } else if (!desiredWa) {
        whatsappNumberChanged = true
      } else {
        desiredWa.value = verifiedRow.value
      }
    }

    const rowsToDelete = existing.filter((ex) => {
      if (verifiedRow && ex.id === verifiedRow.id && !whatsappNumberChanged) return false
      const stillDesired = sanitizedDesired.some(
        (des: any) => des.type === ex.type && des.value.trim().toLowerCase() === ex.value.trim().toLowerCase()
      )
      return !stillDesired
    })

    if (rowsToDelete.length > 0) {
      const deleteIds = rowsToDelete.map((r) => r.id)
      const { error: delErr } = await (supabase.from('contact_methods') as any)
        .delete()
        .in('id', deleteIds)
        .eq('profile_id', userId)

      if (delErr) {
        return { error: `Error al actualizar medios de contacto eliminados: ${delErr.message}` }
      }
    }

    const now = new Date().toISOString()
    const rowsToInsert: any[] = []

    for (const des of sanitizedDesired) {
      const match = existing.find(
        (ex) => ex.type === des.type && ex.value.trim().toLowerCase() === des.value.trim().toLowerCase()
      )

      if (match) {
        if (Boolean(des.is_public !== false) !== Boolean(match.is_public)) {
          const { error: upErr } = await (supabase.from('contact_methods') as any)
            .update({ is_public: des.is_public !== false })
            .eq('id', match.id)
            .eq('profile_id', userId)

          if (upErr) {
            return { error: `Error al actualizar visibilidad de contacto: ${upErr.message}` }
          }
        }
      } else {
        rowsToInsert.push({
          profile_id: userId,
          type: des.type,
          value: des.value.trim(),
          is_public: des.is_public !== false,
          consent_at: now,
        })
      }
    }

    if (rowsToInsert.length > 0) {
      const { error: insErr } = await (supabase.from('contact_methods') as any)
        .insert(rowsToInsert)

      if (insErr) {
        return { error: `Error al guardar nuevos medios de contacto: ${insErr.message}` }
      }
    }

    return { error: null }
  } catch (e: any) {
    return { error: e.message || 'Error inesperado al sincronizar medios de contacto.' }
  }
}

const PUBLIC_PROFILE_FIELDS = 'id, name, slug, photo_url, bio, provincia, localidad, zona_trabajo, disponibilidad, modalidad, account_type, hybrid_presencial_pct, hybrid_remoto_pct, intent, has_resume, whatsapp_verified'
const PUBLIC_PROFILE_SEARCH_FIELDS = ['name', 'bio', 'provincia', 'localidad', 'zona_trabajo']
const SEARCH_CANDIDATE_LIMIT = 1000

function searchDocumentForProfile(profile: ProfileWithDetails) {
  return {
    publicText: [profile.name, profile.bio || '', profile.provincia, profile.localidad, profile.zona_trabajo || ''].join(' '),
    workText: [...(profile.skills || []), ...(profile.services || []).map((service) => service.title)].join(' '),
  }
}

function normalizedSearchTerms(filters: { query?: string; category?: string }) {
  const terms = new Set<string>()
  const catalogSpellings = CATEGORIES.flatMap((category) => category.subcategories || [])
  const addSearchVariants = (value: string) => searchTermVariants(value, catalogSpellings).forEach((term) => terms.add(term))

  if (filters.query?.trim()) {
    const interpretation = interpretSearch(filters.query)
    addSearchVariants(filters.query)
    interpretation.expandedTerms.forEach((term) => addSearchVariants(term))
  }

  if (filters.category) {
    categorySearchTerms(filters.category, CATEGORIES).forEach(addSearchVariants)
  }

  return Array.from(terms)
    .flatMap((term) => [term, ...expandSearchTermVariants(term)])
    .flatMap((term) => {
      const safeTerm = term.replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim()
      return [safeTerm, ...safeTerm.split(' ')]
    })
    .filter((term, index, all) => term.length > 2 && all.indexOf(term) === index)
    .slice(0, 32)
}

function postgrestLikeFilters(fields: string[], terms: string[]) {
  return fields.flatMap((field) => terms.map((term) => `${field}.ilike.*${term}*`)).join(',')
}

async function fetchSearchCandidateIds(filters: {
  query?: string
  category?: string
  provincia?: string
  localidad?: string
  modalidad?: string
}) {
  const queryTerms = filters.query?.trim() ? normalizedSearchTerms({ query: filters.query }) : []
  const categoryTerms = filters.category ? normalizedSearchTerms({ category: filters.category }) : []
  const terms = Array.from(new Set([...queryTerms, ...categoryTerms]))
  if (!terms.length) return []

  // A category-only search starts from declared work fields. Descriptive
  // profile fields remain available to the general free-text search.
  let profileQuery: any = null
  if (queryTerms.length) {
    profileQuery = (supabase.from('public_profiles') as any)
      .select('id')
      .or(postgrestLikeFilters(PUBLIC_PROFILE_SEARCH_FIELDS, queryTerms))
      .eq('account_type', 'persona')
      .in('intent', ['ofrecer', 'ambas'])
      .limit(SEARCH_CANDIDATE_LIMIT)

    if (filters.provincia) profileQuery.eq('provincia', filters.provincia)
    if (filters.localidad) profileQuery.ilike('localidad', `%${filters.localidad}%`)
    if (filters.modalidad && filters.modalidad !== 'todas') profileQuery.eq('modalidad', filters.modalidad)
  }

  const [profilesResult, skillsResult, servicesResult] = await Promise.all([
    profileQuery || Promise.resolve({ data: [], error: null }),
    (supabase.from('public_profile_skills') as any)
      .select('profile_id')
      .or(postgrestLikeFilters(['name'], terms))
      .limit(SEARCH_CANDIDATE_LIMIT),
    (supabase.from('public_profile_services') as any)
      .select('profile_id')
      .or(postgrestLikeFilters(['title'], terms))
      .limit(SEARCH_CANDIDATE_LIMIT),
  ])

  const firstError = [profilesResult, skillsResult, servicesResult].find((result) => result.error)?.error
  if (firstError) throw firstError

  return Array.from(new Set([
    ...(skillsResult.data || []).map((row: any) => row.profile_id),
    ...(servicesResult.data || []).map((row: any) => row.profile_id),
    ...(profilesResult.data || []).map((row: any) => row.id),
  ].filter(Boolean))).slice(0, SEARCH_CANDIDATE_LIMIT)
}

async function hydratePublicProfiles(rows: any[]): Promise<ProfileWithDetails[]> {
  const profileIds = rows.map((row) => row.id).filter(Boolean)
  if (!profileIds.length) return []

  const [{ data: authData }, [skillsResult, servicesResult, contactsResult, languagesResult, recommendationsResult, reputationResult, cardKeysByProfile]] = await Promise.all([
    supabase.auth.getUser(),
    Promise.all([
      (supabase.from('public_profile_skills') as any).select('profile_id, name').in('profile_id', profileIds),
      (supabase.from('public_profile_services') as any).select('profile_id, title, description, precio_orientativo').in('profile_id', profileIds),
      (supabase.from('public_profile_contacts') as any).select('profile_id, type, value, is_public').in('profile_id', profileIds),
      (supabase.from('public_profile_languages') as any).select('profile_id, language, level, is_public').in('profile_id', profileIds),
      (supabase.from('public_profile_recommendations') as any).select('id, to_profile_id, from_name, text, context, created_at, status, is_author, rating').in('to_profile_id', profileIds),
      (supabase.from('public_profile_reputation') as any).select('profile_id, average_rating, review_count').in('profile_id', profileIds),
      fetchPublicDigitalCardKeysByProfileIds(profileIds),
    ]),
  ])
  const currentUserId = authData.user?.id || null

  const byProfile = <T extends { profile_id?: string; to_profile_id?: string }>(items: T[] | null | undefined, key: 'profile_id' | 'to_profile_id' = 'profile_id') => {
    const grouped = new Map<string, T[]>()
    for (const item of items || []) {
      const id = item[key]
      if (!id) continue
      grouped.set(id, [...(grouped.get(id) || []), item])
    }
    return grouped
  }

  const skillsByProfile = byProfile(skillsResult.data)
  const servicesByProfile = byProfile(servicesResult.data)
  const contactsByProfile = byProfile(contactsResult.data)
  const languagesByProfile = byProfile(languagesResult.data)
  let publicRecommendations = recommendationsResult
  if (recommendationsResult.error) {
    // Compatibilidad durante el despliegue gradual: las reseñas siguen siendo
    // legibles aunque la vista aún no tenga la columna rating.
    publicRecommendations = await (supabase.from('public_profile_recommendations') as any)
      .select('id, to_profile_id, from_name, text, context, created_at, status, is_author')
      .in('to_profile_id', profileIds)
  }
  const recommendationsByProfile = byProfile(publicRecommendations.data, 'to_profile_id')
  const reputationByProfile = new Map<string, any>((reputationResult.data || []).map((item: any) => [item.profile_id, item]))

  return Promise.all(rows.map(async (row) => ({
    ...row,
    photo_url: await resolveProfilePhotoUrl(row.photo_url),
    status: 'activo' as const,
    company_plan: undefined,
    resume_url: null,
    resume_name: null,
    has_resume: Boolean(row.has_resume),
    whatsapp_verified: Boolean(row.whatsapp_verified),
    whatsapp_verified_at: null,
    public_card_key: cardKeysByProfile.get(row.id) || null,
    created_at: '',
    review_average: Number(reputationByProfile.get(row.id)?.average_rating || 0),
    review_count: Number(reputationByProfile.get(row.id)?.review_count || 0),
    skills: (skillsByProfile.get(row.id) || []).map((item: any) => item.name),
    services: servicesByProfile.get(row.id) || [],
    contact_methods: dedupeContactMethods((contactsByProfile.get(row.id) || []) as any),
    languages: languagesByProfile.get(row.id) || [],
    recommendations: (recommendationsByProfile.get(row.id) || []).map((item: any) => ({
      ...item,
      from_user_id: item.is_author ? currentUserId : null,
    })),
    categories: [],
  })))
}

// Search cards only need public profile fields, skills, services and
// reputation. Avoid loading contact channels, languages, recommendations and
// the current auth user for every result; those details are hydrated on the
// public profile page instead.
async function hydrateSearchProfiles(rows: any[]): Promise<ProfileWithDetails[]> {
  const profileIds = rows.map((row) => row.id).filter(Boolean)
  if (!profileIds.length) return []

  const [skillsResult, servicesResult, reputationResult, cardKeysByProfile] = await Promise.all([
    (supabase.from('public_profile_skills') as any).select('profile_id, name').in('profile_id', profileIds),
    (supabase.from('public_profile_services') as any).select('profile_id, title, description, precio_orientativo').in('profile_id', profileIds),
    (supabase.from('public_profile_reputation') as any).select('profile_id, average_rating, review_count').in('profile_id', profileIds),
    fetchPublicDigitalCardKeysByProfileIds(profileIds),
  ])

  const byProfile = <T extends { profile_id?: string }>(items: T[] | null | undefined) => {
    const grouped = new Map<string, T[]>()
    for (const item of items || []) {
      if (!item.profile_id) continue
      grouped.set(item.profile_id, [...(grouped.get(item.profile_id) || []), item])
    }
    return grouped
  }

  const skillsByProfile = byProfile(skillsResult.data)
  const servicesByProfile = byProfile(servicesResult.data)
  const reputationByProfile = new Map<string, any>((reputationResult.data || []).map((item: any) => [item.profile_id, item]))

  return Promise.all(rows.map(async (row) => ({
    ...row,
    photo_url: await resolveProfilePhotoUrl(row.photo_url),
    status: 'activo' as const,
    company_plan: undefined,
    resume_url: null,
    resume_name: null,
    has_resume: Boolean(row.has_resume),
    whatsapp_verified: Boolean(row.whatsapp_verified),
    whatsapp_verified_at: null,
    public_card_key: cardKeysByProfile.get(row.id) || null,
    created_at: '',
    review_average: Number(reputationByProfile.get(row.id)?.average_rating || 0),
    review_count: Number(reputationByProfile.get(row.id)?.review_count || 0),
    skills: (skillsByProfile.get(row.id) || []).map((item: any) => item.name),
    services: servicesByProfile.get(row.id) || [],
    contact_methods: [],
    languages: [],
    recommendations: [],
    categories: [],
  })))
}

let latestProfileSearchRequest = 0

export const useProfileStore = create<ProfileState>((set, get) => ({
  profiles: [],
  currentProfile: null,
  myProfile: null,
  loading: false,
  fetchProfiles: async (filters = {}) => {
    const requestId = ++latestProfileSearchRequest
    addAppBreadcrumb('profile_search_started')
    set({ loading: true })
    try {
      const hasTextSearch = Boolean(filters.query?.trim() || filters.category)
      const searchCandidateIds = hasTextSearch ? await fetchSearchCandidateIds(filters) : null

      if (requestId !== latestProfileSearchRequest) return

      if (searchCandidateIds && !searchCandidateIds.length) {
        set({ profiles: [], loading: false })
        return
      }

      let query = (supabase.from('public_profiles') as any)
        .select(PUBLIC_PROFILE_FIELDS)

      if (searchCandidateIds) {
        query = query.in('id', searchCandidateIds)
      }
      query = query.eq('account_type', 'persona').in('intent', ['ofrecer', 'ambas'])

      if (filters.provincia) {
        query = query.eq('provincia', filters.provincia)
      }
      if (filters.localidad) {
        query = query.ilike('localidad', `%${filters.localidad}%`)
      }
      if (filters.modalidad && filters.modalidad !== 'todas') {
        query = query.eq('modalidad', filters.modalidad)
      }

      let { data, error } = await query
      if (error) {
        captureAppError(error, 'profile_search_intent_unavailable')
        set({ profiles: [], loading: false })
        return
      }

      let realProfiles: ProfileWithDetails[] = hasTextSearch
        ? await hydrateSearchProfiles((data || []) as any[])
        : await hydratePublicProfiles((data || []) as any[])

      if (requestId !== latestProfileSearchRequest) return

      realProfiles = realProfiles.filter((profile) => hasValidProfileLocation(profile) && isProviderProfile(profile))

      if (filters.category) {
        const categoryTerms = categoryWorkTerms({ subcategories: categorySearchTerms(filters.category, CATEGORIES) })
        realProfiles = realProfiles.filter((profile) => matchesCategoryDocument(searchDocumentForProfile(profile), categoryTerms))
      }

      // Filter by text query if given
      if (filters.query && filters.query.trim()) {
        const interpretation = interpretSearch(filters.query)
        const catalogTerms = CATEGORIES.flatMap((category) => category.subcategories || []).map(normalizeSearchText)
        if (isCatalogSearch(filters.query, catalogTerms, interpretation.expandedTerms)) {
          realProfiles = realProfiles.filter((profile) => matchesSearchDocument(
            filters.query!,
            searchDocumentForProfile(profile),
            catalogTerms,
            interpretation.expandedTerms,
          ))
        } else {
          realProfiles = realProfiles
            .map((profile) => ({ profile, rank: scoreSearchDocument(filters.query!, searchDocumentForProfile(profile), interpretation.expandedTerms) }))
            .filter((item) => item.rank > 0)
            .sort((a, b) => b.rank - a.rank)
            .map((item) => item.profile)
        }
      }

      const hasRefinement = Boolean(
        filters.query?.trim() ||
        filters.category ||
        filters.provincia ||
        filters.localidad?.trim() ||
        (filters.modalidad && filters.modalidad !== 'todas')
      )
      if (!hasRefinement) realProfiles = shuffleProfiles(realProfiles)

      if (requestId === latestProfileSearchRequest) set({ profiles: realProfiles, loading: false })
    } catch (err) {
      if (requestId !== latestProfileSearchRequest) return
      captureAppError(err, 'profile_search')
      console.warn('Error fetching profiles from Supabase:', err)
      set({ profiles: [], loading: false })
    }
  },

  fetchProfileBySlug: async (slug: string) => {
    addAppBreadcrumb('profile_view_started')
    set({ loading: true })
    try {
      const { data, error } = await (supabase.from('public_profiles') as any)
        .select(PUBLIC_PROFILE_FIELDS)
        .eq('slug', slug)
        .maybeSingle()

      if (error) {
        captureAppError(error, 'profile_view_intent_unavailable')
        set({ currentProfile: null, loading: false })
        return null
      }

      if (!error && data && hasValidProfileLocation(data)) {
        const [fullProfile] = await hydratePublicProfiles([data as any])
        set({ currentProfile: fullProfile, loading: false })
        return fullProfile
      }

      // A hidden profile is still visible to its authenticated owner, as it
      // was before the public read model was introduced.
      if (!data) {
        const { data: authData } = await supabase.auth.getUser()
        if (authData.user) {
          const { data: ownProfile } = await (supabase.from('profiles') as any)
            .select('id, slug')
            .eq('id', authData.user.id)
            .eq('slug', slug)
            .maybeSingle()
          if (ownProfile) {
            const own = await get().fetchMyProfile()
            set({ currentProfile: own, loading: false })
            return own
          }
        }
      }

      set({ currentProfile: null, loading: false })
      return null
    } catch (err) {
      captureAppError(err, 'profile_view')
      console.warn('Error fetching profile by slug:', err)
      set({ currentProfile: null, loading: false })
      return null
    }
  },

  fetchMyProfile: async () => {
    try {
      const { data: userData } = await supabase.auth.getUser()
      if (!userData?.user) {
        set({ myProfile: null })
        return null
      }
      const userId = userData.user.id
      let { data, error } = await (supabase.from('profiles') as any)
        .select(`
          id, name, slug, photo_url, account_type, company_plan, resume_url, resume_name, bio, provincia, localidad, zona_trabajo,
          disponibilidad, modalidad, hybrid_presencial_pct, hybrid_remoto_pct, status, intent, created_at, whatsapp_verified, whatsapp_verified_at,
          skills ( name ),
          services ( title, description, precio_orientativo ),
          contact_methods ( id, type, value, is_public ),
          recommendations ( id, from_user_id, from_name, text, context, rating, job_request_id, created_at, status ),
          profile_languages ( language, level, is_public )
        `)
        .eq('id', userId)
        .maybeSingle()

      if (error) {
        const legacyResult = await (supabase.from('profiles') as any)
          .select(`id, name, slug, photo_url, account_type, company_plan, resume_url, resume_name, bio, provincia, localidad, zona_trabajo, disponibilidad, modalidad, status, created_at, updated_at, whatsapp_verified, whatsapp_verified_at, skills ( name ), services ( title, description, precio_orientativo ), contact_methods ( id, type, value, is_public ), recommendations ( id, from_user_id, from_name, text, context, created_at, status ), profile_languages ( language, level, is_public )`)
          .eq('id', userId)
          .maybeSingle()
        data = legacyResult.data ? { ...legacyResult.data, account_type: legacyResult.data.account_type || userData.user.user_metadata?.account_type || userData.user.user_metadata?.accountType } : legacyResult.data
        error = legacyResult.error
      }

      if (error || !data) {
        set({ myProfile: null })
        return null
      }

      const item = data as any
      const { data: reputation } = await (supabase.from('public_profile_reputation') as any)
        .select('average_rating, review_count')
        .eq('profile_id', userId)
        .maybeSingle()
      const profile: ProfileWithDetails = {
        ...item,
        photo_url: await resolveProfilePhotoUrl(item.photo_url),
        whatsapp_verified: Boolean(item.whatsapp_verified),
        whatsapp_verified_at: item.whatsapp_verified_at || null,
        review_average: Number(reputation?.average_rating || 0),
        review_count: Number(reputation?.review_count || 0),
        skills: item.skills?.map((s: any) => s.name) || [],
        services: item.services || [],
        contact_methods: dedupeContactMethods(item.contact_methods || []),
        languages: item.profile_languages || [],
        recommendations: item.recommendations || [],
        categories: [],
      }
      set({ myProfile: profile })
      return profile
    } catch (e) {
      captureAppError(e, 'profile_load_current')
      console.warn('fetchMyProfile error:', e)
      set({ myProfile: null })
      return null
    }
  },

  createProfile: async (profileData) => {
    addAppBreadcrumb('profile_save_started')
    try {
      const provincia = normalizeProfileLocation(profileData.provincia)
      const localidad = normalizeProfileLocation(profileData.localidad)
      if (!provincia || !localidad) {
        return { error: 'La provincia y la localidad son obligatorias para publicar un perfil.' }
      }
      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError || !userData?.user) {
        return { error: 'Debes iniciar sesión para publicar un perfil.' }
      }

      const userId = userData.user.id

      // Check if user already has an existing profile (update vs insert)
      let { data: existingProfile, error: existingProfileError } = await (supabase.from('profiles') as any)
        .select('id, slug, status, intent, whatsapp_verified, whatsapp_verified_at')
        .eq('id', userId)
        .maybeSingle()

      let intentColumnAvailable = !existingProfileError
      if (existingProfileError && PROFILE_INTENT_COLUMN_MISSING_RE.test(existingProfileError.message || '')) {
        const legacyProfile = await (supabase.from('profiles') as any)
          .select('id, slug, status, whatsapp_verified, whatsapp_verified_at')
          .eq('id', userId)
          .maybeSingle()
        existingProfile = legacyProfile.data
        existingProfileError = legacyProfile.error
        intentColumnAvailable = false
      }
      if (existingProfileError) return { error: existingProfileError.message }

      let slug = existingProfile?.slug
      if (!slug) {
        slug = profileData.name
          .toLowerCase()
          .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') + '-' + Math.random().toString(36).substring(2, 6)
      }

      const explicitIntent = normalizeProfileIntent(profileData.intent)
      const existingIntent = normalizeProfileIntent(existingProfile?.intent)
      const intentFromAuth = normalizeProfileIntent(userData.user.user_metadata?.intent)
      const intentToPersist = explicitIntent || existingIntent || (!intentColumnAvailable || !existingProfile ? intentFromAuth : null)
      const requestedStatus = profileData.status || existingProfile?.status || 'activo'
      const targetStatus = !intentColumnAvailable && intentToPersist === 'buscar'
        ? 'oculto'
        : requestedStatus

      if (existingProfile) {
        // 1. Update Profile
        const updatePayload: any = {
          name: profileData.name,
          bio: profileData.bio || null,
          provincia,
          localidad,
          zona_trabajo: profileData.zona_trabajo || null,
          disponibilidad: profileData.disponibilidad || 'disponible',
          modalidad: profileData.modalidad || 'presencial',
          hybrid_presencial_pct: profileData.modalidad === 'ambas' ? profileData.hybrid_presencial_pct : null,
          hybrid_remoto_pct: profileData.modalidad === 'ambas' ? profileData.hybrid_remoto_pct : null,
          status: targetStatus,
          photo_url: profileData.photo_url || null,
          resume_url: profileData.resume_url || null,
          resume_name: profileData.resume_name || null,
          updated_at: new Date().toISOString(),
          ...(intentColumnAvailable && intentToPersist ? { intent: intentToPersist } : {})
        }
        if (profileData.notify_whatsapp !== undefined) {
          updatePayload.notify_whatsapp = profileData.notify_whatsapp
        }

        let { error: profileError } = await (supabase.from('profiles') as any)
          .update(updatePayload)
          .eq('id', userId)

        if (profileError && HYBRID_COLUMN_MISSING_RE.test(profileError.message || '')) {
          const retry = await (supabase.from('profiles') as any)
            .update(withoutHybridPercentages(updatePayload))
            .eq('id', userId)
          profileError = retry.error
        }

        if (profileError && intentColumnAvailable && PROFILE_INTENT_COLUMN_MISSING_RE.test(profileError.message || '')) {
          const retry = await (supabase.from('profiles') as any)
            .update(withoutProfileIntent(updatePayload))
            .eq('id', userId)
          profileError = retry.error
        }

        if (profileError) return { error: profileError.message }

        // Clean previous related records to replace cleanly (contact_methods is reconciled separately)
        const { error: skillsDeleteError } = await (supabase.from('skills') as any).delete().eq('profile_id', userId)
        if (skillsDeleteError) return { error: `No se pudieron actualizar las habilidades: ${skillsDeleteError.message}` }
        const { error: servicesDeleteError } = await (supabase.from('services') as any).delete().eq('profile_id', userId)
        if (servicesDeleteError) return { error: `No se pudieron actualizar los servicios: ${servicesDeleteError.message}` }
      } else {
        // 1. Insert Profile
        const insertPayload: any = {
          id: userId,
          name: profileData.name,
          slug: slug,
          bio: profileData.bio || null,
          provincia,
          localidad,
          zona_trabajo: profileData.zona_trabajo || null,
          disponibilidad: profileData.disponibilidad || 'disponible',
          modalidad: profileData.modalidad || 'presencial',
          hybrid_presencial_pct: profileData.modalidad === 'ambas' ? profileData.hybrid_presencial_pct : null,
          hybrid_remoto_pct: profileData.modalidad === 'ambas' ? profileData.hybrid_remoto_pct : null,
          status: targetStatus,
          photo_url: profileData.photo_url || null,
          resume_url: profileData.resume_url || null,
          resume_name: profileData.resume_name || null,
          notify_whatsapp: profileData.notify_whatsapp ?? true,
          ...(intentColumnAvailable && intentToPersist ? { intent: intentToPersist } : {})
        }

        let { error: profileError } = await (supabase.from('profiles') as any).insert(insertPayload)

        if (profileError && HYBRID_COLUMN_MISSING_RE.test(profileError.message || '')) {
          const retry = await (supabase.from('profiles') as any).insert(withoutHybridPercentages(insertPayload))
          profileError = retry.error
        }

        if (profileError && intentColumnAvailable && PROFILE_INTENT_COLUMN_MISSING_RE.test(profileError.message || '')) {
          const retry = await (supabase.from('profiles') as any).insert(withoutProfileIntent(insertPayload))
          profileError = retry.error
        }

        if (profileError) return { error: profileError.message }
      }

      if (explicitIntent && (!intentColumnAvailable || intentFromAuth !== explicitIntent)) {
        const { error: metadataError } = await supabase.auth.updateUser({ data: { intent: explicitIntent } })
        if (metadataError && !intentColumnAvailable) return { error: metadataError.message }
      }

      await replaceProfileLanguages(userId, profileData.languages || [])

      // 2. Insert Skills
      if (profileData.skills?.length) {
        const skillsRows = profileData.skills.map((s: string) => ({
          profile_id: userId,
          name: s.trim()
        })).filter((s: any) => s.name)

        if (skillsRows.length) {
          const { error: skillsError } = await (supabase.from('skills') as any).insert(skillsRows)
          if (skillsError) return { error: `No se pudieron guardar las habilidades: ${skillsError.message}` }
        }
      }

      // 3. Insert Services
      if (profileData.services?.length) {
        const serviceRows = profileData.services.map((srv: any) => ({
          profile_id: userId,
          title: srv.title,
          description: srv.description || null,
          precio_orientativo: srv.precio_orientativo || null
        })).filter((s: any) => s.title)

        if (serviceRows.length) {
          const { error: servicesError } = await (supabase.from('services') as any).insert(serviceRows)
          if (servicesError) return { error: `No se pudieron guardar los servicios: ${servicesError.message}` }
        }
      }

      // 4. Reconcile Contact Methods safely
      const isWAVerified = Boolean(existingProfile?.whatsapp_verified || get().myProfile?.whatsapp_verified)
      const contactSync = await reconcileContactMethods(userId, profileData.contact_methods || [], isWAVerified)
      if (contactSync.error) {
        captureAppError(new Error(contactSync.error), 'profile_contact_sync')
        return { error: contactSync.error }
      }

      if (contactSync.whatsappNumberChanged) {
        // Invocar RPC atómica y transaccional para invalidar la certificación y actualizar de forma segura
        const newWa = (profileData.contact_methods || []).find((c: any) => c.type === 'whatsapp')?.value || ''
        try {
          const { error: rpcErr } = await (supabase.rpc as any)('user_update_verified_whatsapp', {
            p_new_phone: newWa,
          })
          if (rpcErr) {
            console.warn('user_update_verified_whatsapp aviso/fallback:', rpcErr.message)
            // Fallback directo por si la migración aún no fue ejecutada
            await (supabase.from('profiles') as any)
              .update({ whatsapp_verified: false, whatsapp_verified_at: null })
              .eq('id', userId)
            await (supabase.from('whatsapp_verification_requests') as any)
              .update({ status: 'rechazado' })
              .eq('profile_id', userId)
              .eq('status', 'pendiente')
          }
        } catch (e) {
          console.warn('user_update_verified_whatsapp omitida:', e)
        }

        const localWA = getLocalVerifiedWA()
        delete localWA[userId]
        saveLocalVerifiedWA(localWA)
      }

      // Refresh myProfile in state
      await get().fetchMyProfile()

      return { error: null, slug }
    } catch (err: any) {
      captureAppError(err, 'profile_save')
      return { error: err.message || 'Error inesperado al guardar el perfil.' }
    }
  },

  updateProfileVisibility: async (profileId, status) => {
    addAppBreadcrumb('profile_visibility_update_started')
    try {
      if (status === 'activo') {
        const { data: userData } = await supabase.auth.getUser()
        const ownIntent = normalizeProfileIntent(userData.user?.user_metadata?.intent)
        if (userData.user?.id === profileId && ownIntent === 'buscar') {
          return { error: 'Una cuenta configurada para buscar no puede publicarse como proveedor.' }
        }
      }

      const now = new Date().toISOString()
      const { error } = await (supabase.from('profiles') as any)
        .update({ status, updated_at: now })
        .eq('id', profileId)
      if (error) return { error: error.message }

      set((s) => {
        const updateObj = (p: ProfileWithDetails | null) =>
          p && p.id === profileId ? { ...p, status } : p

        return {
          currentProfile: updateObj(s.currentProfile),
          myProfile: updateObj(s.myProfile),
          profiles: s.profiles.map((p) => (p.id === profileId ? { ...p, status } : p)),
        }
      })

      return { error: null }
    } catch (e: any) {
      captureAppError(e, 'profile_visibility_update')
      return { error: e.message || 'Error al actualizar visibilidad.' }
    }
  },

  verifyWhatsApp: async (profileId, phone, _code) => {
    addAppBreadcrumb('whatsapp_verification_started')
    return { error: 'La aprobación final de WhatsApp debe realizarla Administración.' }
    void profileId
    void phone
    void _code
  },

  requestWhatsAppVerification: async (profileId, profileName, profileSlug, phoneDeclared) => {
    addAppBreadcrumb('whatsapp_verification_request_started')
    try {
      const officialPhone = (await getOperationalSettings()).officialWhatsApp

      // 1. Comprobar en Supabase si ya existe una solicitud en estado 'pendiente' para este perfil
      try {
        const { data: pendingDb, error: checkErr } = await (supabase.from('whatsapp_verification_requests') as any)
          .select('*')
          .eq('profile_id', profileId)
          .eq('status', 'pendiente')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()

        if (!checkErr && pendingDb?.id) {
          // Si la solicitud expiró, la marcamos como rechazada usando la RPC autorizada bajo RLS
          if (isVerificationRequestExpired(pendingDb.expires_at)) {
            try {
              await (supabase.rpc as any)('user_expire_pending_whatsapp_request', {
                p_request_id: pendingDb.id,
              })
            } catch {
              // Fallback directo por si la migración aún no se ejecutó
              await (supabase.from('whatsapp_verification_requests') as any)
                .update({ status: 'rechazado' })
                .eq('id', pendingDb.id)
                .catch(() => {})
            }
          } else {
            // Solicitud vigente: devolvemos la existente
            return {
              error: null,
              code: pendingDb.code,
              officialPhone,
              requestId: pendingDb.id,
              alreadyPending: true,
            }
          }
        }
      } catch (checkErr) {
        console.warn('Verificación previa en Supabase de solicitud WhatsApp pendiente omitida:', checkErr)
      }

      // 2. Comprobar en memoria local si existe una solicitud pendiente vigente
      const localExisting = getLocalWARequests().find(
        (r) => r.profile_id === profileId && r.status === 'pendiente'
      )
      if (localExisting) {
        if (isVerificationRequestExpired(localExisting.expires_at)) {
          localExisting.status = 'rechazado'
          saveLocalWARequests(getLocalWARequests())
        } else {
          return {
            error: null,
            code: localExisting.code,
            officialPhone,
            requestId: localExisting.id,
            alreadyPending: true,
          }
        }
      }

      // 3. Crear una única solicitud nueva con referencia criptográfica y vencimiento de 48 horas
      const code = generateWhatsAppReference()
      const requestId = generateUUID()
      const now = new Date().toISOString()
      const expiresAt = calculateExpirationDate(48)

      const newReq: WhatsAppVerificationRequest = {
        id: requestId,
        profile_id: profileId,
        profile_name: profileName,
        profile_slug: profileSlug,
        phone_declared: phoneDeclared,
        code,
        status: 'pendiente',
        reviewed_at: null,
        expires_at: expiresAt,
        created_at: now,
      }

      // Guardar localmente
      const existing = getLocalWARequests().filter(
        (r) => !(r.profile_id === profileId && r.status === 'pendiente')
      )
      saveLocalWARequests([newReq, ...existing])

      // Insertar en Supabase (con fallback tolerante si la migración de expires_at aún no fue aplicada)
      try {
        let insertRes = await (supabase.from('whatsapp_verification_requests') as any).insert({
          id: requestId,
          profile_id: profileId,
          profile_name: profileName,
          profile_slug: profileSlug,
          phone_declared: phoneDeclared,
          code,
          status: 'pendiente',
          expires_at: expiresAt,
          created_at: now,
        }).select().maybeSingle()

        // Si la columna expires_at aún no existe en el esquema remoto, reintentar sin ella
        if (insertRes.error && /expires_at|PGRST204|42703/i.test(insertRes.error.message || '')) {
          insertRes = await (supabase.from('whatsapp_verification_requests') as any).insert({
            id: requestId,
            profile_id: profileId,
            profile_name: profileName,
            profile_slug: profileSlug,
            phone_declared: phoneDeclared,
            code,
            status: 'pendiente',
            created_at: now,
          }).select().maybeSingle()
        }

        const { data: inserted, error: insErr } = insertRes

        if (insErr) {
          // Si colisiona con el índice único o constraint de solicitud pendiente, recuperar la existente
          if (/unique|duplicate|idx_unique_pending_wa_request/i.test(insErr.message || '')) {
            const { data: existingPending } = await (supabase.from('whatsapp_verification_requests') as any)
              .select('*')
              .eq('profile_id', profileId)
              .eq('status', 'pendiente')
              .order('created_at', { ascending: false })
              .limit(1)
              .maybeSingle()
            if (existingPending?.id) {
              return {
                error: null,
                code: existingPending.code,
                officialPhone,
                requestId: existingPending.id,
                alreadyPending: true,
              }
            }
          }
          console.warn('Supabase insert whatsapp_verification_requests notice:', insErr.message)
        } else if (inserted?.id) {
          newReq.id = inserted.id
        }
      } catch (e) {
        console.warn('Supabase insert whatsapp_verification_requests skipped:', e)
      }

      return {
        error: null,
        code,
        officialPhone,
        requestId: newReq.id,
      }
    } catch (e: any) {
      captureAppError(e, 'whatsapp_verification_request')
      return {
        error: e.message || 'Error al iniciar la solicitud de verificación.',
        officialPhone: (await getOperationalSettings()).officialWhatsApp,
      }
    }
  },

  fetchPendingWhatsAppVerifications: async () => {
    addAppBreadcrumb('whatsapp_verification_admin_load_started')
    const local = getLocalWARequests()
    try {
      const { data, error } = await (supabase.from('whatsapp_verification_requests') as any)
        .select('*')
        .order('created_at', { ascending: false })

      if (!error && data) {
        const dbIds = new Set(data.map((d: any) => d.id))
        const merged = [
          ...data,
          ...local.filter((l) => !dbIds.has(l.id)),
        ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())

        const profileIds = Array.from(new Set(merged.map((request) => request.profile_id)))
        if (!profileIds.length) return []
        const { data: existingProfiles, error: profileError } = await (supabase.from('profiles') as any)
          .select('id')
          .in('id', profileIds)
        if (profileError) return merged
        const existingIds = new Set((existingProfiles || []).map((profile: any) => profile.id))
        const validRequests = merged.filter((request) => existingIds.has(request.profile_id))
        saveLocalWARequests(validRequests)
        return validRequests
      }
    } catch (e) {
      captureAppError(e, 'whatsapp_verification_admin_load')
      console.warn('Supabase fetchPendingWhatsAppVerifications failed, using local:', e)
    }
    return local
  },

  adminApproveWhatsAppVerification: async (requestId, code) => {
    addAppBreadcrumb('whatsapp_verification_approval_started')
    try {
      const { data, error } = await (supabase.rpc as any)('admin_approve_whatsapp_verification', {
        p_request_id: requestId,
        p_code: code,
      })
      if (error) return { error: error.message }

      const approved = Array.isArray(data) ? data[0] : data
      const profileId = approved?.approved_profile_id
      const phone = approved?.approved_phone
      if (!profileId || !phone) return { error: 'La aprobación no devolvió un perfil o teléfono válido.' }
      const now = new Date().toISOString()

      const local = getLocalWARequests().map((r) =>
        r.id === requestId || (r.profile_id === profileId && r.status === 'pendiente')
          ? { ...r, status: 'aprobado' as const, reviewed_at: now }
          : r
      )
      saveLocalWARequests(local)
      const localWA = getLocalVerifiedWA()
      localWA[profileId] = { phone, at: now }
      saveLocalVerifiedWA(localWA)

      // 5. Update Zustand store
      set((s) => {
        const updateObj = (p: ProfileWithDetails | null) =>
          p && p.id === profileId ? {
            ...p,
            whatsapp_verified: true,
            whatsapp_verified_at: now,
            contact_methods: (() => {
              const contacts = p.contact_methods || []
              const whatsappIndex = contacts.findIndex((contact) => contact.type === 'whatsapp')
              if (whatsappIndex < 0) {
                return [...contacts, { type: 'whatsapp' as const, value: phone, is_public: false }]
              }
              return contacts.map((contact, index) =>
                index === whatsappIndex ? { ...contact, value: phone } : contact
              )
            })(),
          } : p

        return {
          currentProfile: updateObj(s.currentProfile),
          myProfile: updateObj(s.myProfile),
          profiles: s.profiles.map((p) =>
            p.id === profileId
              ? updateObj(p)!
              : p
          ),
        }
      })

      // 6. Send in-app notification to the professional
      try {
        const { useNotificationStore } = await import('@/stores/notification-store')
        void useNotificationStore.getState().addNotification({
          kind: 'admin_whatsapp_verification',
          requestId,
        })
      } catch (e) {
        console.warn('Notification send failed:', e)
      }

      return { error: null }
    } catch (e: any) {
      captureAppError(e, 'whatsapp_verification_admin_approve')
      return { error: e.message || 'Error al aprobar la verificación.' }
    }
  },

  adminRejectWhatsAppVerification: async (requestId) => {
    addAppBreadcrumb('whatsapp_verification_rejection_started')
    try {
      const now = new Date().toISOString()
      const local = getLocalWARequests().map((r) =>
        r.id === requestId
          ? { ...r, status: 'rechazado' as const, reviewed_at: now }
          : r
      )
      saveLocalWARequests(local)

      try {
        await (supabase.from('whatsapp_verification_requests') as any)
          .update({ status: 'rechazado', reviewed_at: now })
          .eq('id', requestId)
      } catch (e) {
        console.warn('Supabase reject request skipped:', e)
      }

      return { error: null }
    } catch (e: any) {
      captureAppError(e, 'whatsapp_verification_admin_reject')
      return { error: e.message || 'Error al rechazar verificación.' }
    }
  },

  fetchUnconfirmedRegistrations: async (filter = 'todos') => {
    addAppBreadcrumb('admin_unconfirmed_registrations_load_started')
    try {
      // Intentar primero con la nueva RPC protegida que soporta filtros y tracking separado
      const { data: statusData, error: statusError } = await (supabase.rpc as any)(
        'admin_get_auth_users_verification_status',
        { p_filter: filter }
      )
      if (!statusError && statusData) {
        return statusData
      }

      // Fallback a la RPC anterior si la nueva no ha sido ejecutada aún
      const { data, error } = await (supabase.rpc as any)('admin_get_unconfirmed_registrations')
      if (error) {
        console.warn('RPC admin_get_unconfirmed_registrations notice:', error.message)
        return []
      }
      return data || []
    } catch (err) {
      captureAppError(err, 'admin_unconfirmed_registrations_load')
      console.warn('Error loading unconfirmed registrations:', err)
      return []
    }
  },

  adminResendUserVerification: async (targetUserId: string) => {
    addAppBreadcrumb('admin_resend_user_verification_started')
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const token = sessionData.session?.access_token
      if (!token) {
        return { error: 'No hay una sesión activa de administrador.' }
      }

      const { data, error } = await supabase.functions.invoke('admin-auth-resend', {
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: { target_user_id: targetUserId },
      })

      if (error) {
        let msg = error.message
        if ((error as any).context && typeof (error as any).context.json === 'function') {
          try {
            const body = await (error as any).context.json()
            if (body?.message || body?.error) msg = body.message || body.error
          } catch {}
        }
        return { error: msg }
      }
      if (data?.error) {
        return {
          error: data.message || data.error,
          remainingSeconds: data.remaining_seconds,
        }
      }
      return { success: true, remainingSeconds: data?.remaining_cooldown || 60 }
    } catch (err: any) {
      captureAppError(err, 'admin_resend_user_verification')
      return { error: err.message || 'Error al solicitar el reenvío de confirmación.' }
    }
  },

  adminTriggerRemindersBatch: async () => {
    addAppBreadcrumb('admin_trigger_reminders_batch_started')
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const token = sessionData.session?.access_token
      const { data, error } = await supabase.functions.invoke('process-unconfirmed-reminders', {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      })
      if (error) {
        let msg = error.message
        if ((error as any).context && typeof (error as any).context.json === 'function') {
          try {
            const body = await (error as any).context.json()
            if (body?.message || body?.error) msg = body.message || body.error
          } catch {}
        }
        return { error: msg }
      }
      if (data?.error) {
        return { error: data.details || data.error }
      }
      return {
        ok: true,
        sent: data?.sent || 0,
        skipped: data?.skipped || 0,
        total_candidates: data?.total_candidates || 0,
      }
    } catch (err: any) {
      captureAppError(err, 'admin_trigger_reminders_batch')
      return { error: err.message || 'Error al ejecutar el lote de recordatorios.' }
    }
  },

  adminCleanupAbandonedAccounts: async (dryRun = true) => {
    addAppBreadcrumb('admin_cleanup_abandoned_accounts_started')
    try {
      const { data, error } = await (supabase.rpc as any)('admin_cleanup_abandoned_accounts', { dry_run: dryRun })
      if (error) {
        return { error: error.message, results: [] }
      }
      return { error: null, results: data || [] }
    } catch (err: any) {
      captureAppError(err, 'admin_cleanup_abandoned_accounts')
      return { error: err.message || 'Error al procesar limpieza de cuentas.', results: [] }
    }
  },

  deleteAccount: async (profileId, payload) => {
    try {
      const now = new Date().toISOString()
      const current = get().myProfile
      const deletionRecord: AccountDeletionRecord = {
        id: generateUUID(),
        user_id: profileId,
        user_email: payload.userEmail || null,
        profile_name: current?.name || 'Perfil',
        profile_slug: current?.slug || '',
        reason: payload.reason,
        explanation: payload.explanation,
        created_at: now,
      }

      // 1. Save to local deletions
      const localDeletions = [deletionRecord, ...getLocalDeletions()]
      saveLocalDeletions(localDeletions)

      // 2. Try saving to Supabase account_deletions table
      try {
        await (supabase.from('account_deletions') as any).insert({
          id: deletionRecord.id,
          user_id: profileId,
          user_email: payload.userEmail || null,
          profile_name: deletionRecord.profile_name,
          profile_slug: deletionRecord.profile_slug,
          reason: payload.reason,
          explanation: payload.explanation,
        })
      } catch (e) {
        console.warn('Supabase insert account_deletions skipped:', e)
      }

      // 3. Mark profile as 'eliminado' in Supabase
      try {
        await (supabase.from('profiles') as any)
          .update({ status: 'eliminado', updated_at: now })
          .eq('id', profileId)
      } catch (e) {
        console.warn('Supabase mark profile deleted skipped:', e)
      }

      // 4. Clear local profile state
      set({ myProfile: null, currentProfile: null })

      return { error: null, success: true }
    } catch (e: any) {
      captureAppError(e, 'account_delete')
      return { error: e.message || 'Error al procesar la baja de la cuenta.' }
    }
  },

  fetchAccountDeletions: async () => {
    const local = getLocalDeletions()
    try {
      const { data, error } = await (supabase.from('account_deletions') as any)
        .select('*')
        .order('created_at', { ascending: false })

      if (!error && data) {
        const dbIds = new Set(data.map((d: any) => d.id))
        const merged = [
          ...data,
          ...local.filter((l) => !dbIds.has(l.id)),
        ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())

        saveLocalDeletions(merged)
        return merged
      }
    } catch (e) {
      captureAppError(e, 'account_deletions_load')
      console.warn('Supabase fetchAccountDeletions failed, using cache:', e)
    }
    return local
  },

  fetchReviewableJobs: async (profileId) => {
    try {
      const { data: userData } = await supabase.auth.getUser()
      if (!userData.user) return []
      const { data, error } = await (supabase.from('job_requests') as any)
        .select('id, title, created_at')
        .eq('client_id', userData.user.id)
        .eq('profile_id', profileId)
        .eq('status', 'completado')
        .order('created_at', { ascending: false })
      if (error) {
        captureAppError(error, 'reviewable_jobs_load')
        return []
      }
      return (data || []) as ReviewableJob[]
    } catch (err) {
      captureAppError(err, 'reviewable_jobs_load')
      return []
    }
  },

  submitRecommendation: async (profileId, data) => {
    addAppBreadcrumb('review_submit_started')
    try {
      if (!data.text || data.text.trim().length < 10) {
        return { error: 'La reseña debe tener al menos 10 caracteres.' }
      }
      if (!data.job_request_id) return { error: 'Seleccioná el trabajo realizado.' }
      if (!Number.isInteger(data.rating) || data.rating < 1 || data.rating > 5) {
        return { error: 'Seleccioná una puntuación de 1 a 5 estrellas.' }
      }

      const { data: userData } = await supabase.auth.getUser()
      if (!userData?.user) {
        return { error: 'Debés iniciar sesión con tu cuenta para dejar una reseña.' }
      }
      if (userData.user.id === profileId) {
        return { error: 'No podés escribir una reseña sobre tu propio perfil.' }
      }

      const authorName = get().myProfile?.name || 'Usuario de LABURANTE'
      const { data: inserted, error } = await (supabase.rpc as any)('submit_review', {
        p_target_profile_id: profileId,
        p_job_request_id: data.job_request_id,
        p_rating: data.rating,
        p_text: data.text.trim(),
        p_context: data.context?.trim() || null,
      })

      if (error) return { error: error.message }
      const insertedId = typeof inserted === 'string' ? inserted : inserted?.id

      const current = get().currentProfile
      if (current && (current.id === profileId || current.slug === profileId)) {
        const newRec = {
          id: insertedId || `rec_${Date.now()}`,
          from_user_id: userData.user.id,
          from_name: authorName,
          text: data.text.trim(),
          context: data.context?.trim() || null,
          rating: data.rating,
          job_request_id: data.job_request_id,
          created_at: new Date().toISOString(),
          status: 'pendiente' as const
        }
        set({ currentProfile: { ...current, recommendations: [newRec, ...(current.recommendations || [])] } })
      }

      if (insertedId && userData?.user?.id) {
        try {
          const { useNotificationStore } = await import('@/stores/notification-store')
          const notifRes = await useNotificationStore.getState().addNotification({
            kind: 'review',
            recommendationId: insertedId,
          })
          if (notifRes.error) {
            console.warn('Review notification could not be created:', notifRes.error)
          }
        } catch (notifErr) {
          captureAppError(notifErr, 'review_notification_create')
          console.warn('Failed to dispatch notification for review:', notifErr)
        }
      }

      return { error: null }
    } catch (err: any) {
      captureAppError(err, 'review_submit')
      return { error: err.message || 'Error al guardar la reseña.' }
    }
  },

  updateRecommendation: async (recommendationId, data) => {
    try {
      if (!data.text?.trim() || data.text.trim().length < 10) return { error: 'La reseña debe tener al menos 10 caracteres.' }
      const { error } = await (supabase.from('recommendations') as any).update({ text: data.text.trim(), context: data.context?.trim() || null }).eq('id', recommendationId)
      if (error) return { error: error.message }
      set((state) => ({ currentProfile: state.currentProfile ? { ...state.currentProfile, recommendations: state.currentProfile.recommendations?.map((rec) => rec.id === recommendationId ? { ...rec, text: data.text.trim(), context: data.context?.trim() || null } : rec) } : null }))
      return { error: null }
    } catch (err: any) { captureAppError(err, 'review_update'); return { error: err.message || 'Error al editar la reseña.' } }
  },

  moderateRecommendation: async (recommendationId, status) => {
    try {
      const { error } = await (supabase.from('recommendations') as any).update({ status }).eq('id', recommendationId)
      if (error) return { error: error.message }
      set((state) => ({ currentProfile: state.currentProfile ? { ...state.currentProfile, recommendations: state.currentProfile.recommendations?.map((rec) => rec.id === recommendationId ? { ...rec, status } : rec) } : null }))
      return { error: null }
    } catch (err: any) { captureAppError(err, 'review_moderation'); return { error: err.message || 'Error al actualizar la reseña.' } }
  },

  deleteRecommendation: async (recommendationId) => {
    try {
      // 1. Try RPC delete_recommendation first (handles owner, author, and admin via SECURITY DEFINER)
      const { error: rpcError } = await (supabase.rpc as any)('delete_recommendation', {
        target_id: recommendationId,
      })

      if (!rpcError) {
        set((state) => ({
          currentProfile: state.currentProfile ? {
            ...state.currentProfile,
            recommendations: state.currentProfile.recommendations?.filter((rec) => rec.id !== recommendationId)
          } : null,
          myProfile: state.myProfile ? {
            ...state.myProfile,
            recommendations: state.myProfile.recommendations?.filter((rec) => rec.id !== recommendationId)
          } : null
        }))
        return { error: null }
      }

      // 2. Fallback to direct DELETE with .select() to verify rows affected
      const { data: deletedRows, error: deleteError } = await (supabase.from('recommendations') as any)
        .delete()
        .eq('id', recommendationId)
        .select('id')

      if (deleteError) return { error: deleteError.message }

      if (!deletedRows || deletedRows.length === 0) {
        return { error: 'No se pudo eliminar la reseña en la base de datos. Por favor corré el script supabase/migration_fix_reviews_and_notifications.sql en Supabase.' }
      }

      set((state) => ({
        currentProfile: state.currentProfile ? {
          ...state.currentProfile,
          recommendations: state.currentProfile.recommendations?.filter((rec) => rec.id !== recommendationId)
        } : null,
        myProfile: state.myProfile ? {
          ...state.myProfile,
          recommendations: state.myProfile.recommendations?.filter((rec) => rec.id !== recommendationId)
        } : null
      }))
      return { error: null }
    } catch (err: any) { captureAppError(err, 'review_delete'); return { error: err.message || 'Error al eliminar la reseña.' } }
  },

  submitReport: async (profileId, reason, description, jobRequestId) => {
    try {
      if (jobRequestId) {
        const { error } = await (supabase.rpc as any)('submit_report_for_job', {
          target_job_request_id: jobRequestId,
          target_profile_id: profileId,
          report_reason_value: reason,
          report_description: description || null,
        })
        if (error) return { error: error.message }
        return { error: null }
      }

      const { error } = await (supabase.from('reports') as any).insert({
        profile_id: profileId,
        reason: reason as any,
        description: description || null
      })
      if (error) return { error: error.message }
      return { error: null }
    } catch (err: any) {
      captureAppError(err, 'profile_report')
      return { error: err.message || 'Error al enviar reporte.' }
    }
  },

  updateMyIntent: async (intent: ProfileIntent) => {
    addAppBreadcrumb('update_profile_intent_started')
    try {
      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError || !userData.user) {
        return { error: 'No hay sesión de usuario activa.' }
      }
      const userId = userData.user.id

      // 1. Actualizar ÚNICAMENTE profiles.intent en base de datos
      const { error: profileError } = await (supabase.from('profiles') as any)
        .update({ intent })
        .eq('id', userId)

      if (profileError) {
        captureAppError(profileError, 'update_my_intent_profile_error')
        return { error: profileError.message || 'Error al guardar la intención en tu perfil.' }
      }

      // 2. Sincronizar metadata en auth.users
      const { error: authError } = await supabase.auth.updateUser({
        data: { intent },
      })
      if (authError) {
        console.warn('Advertencia al sincronizar intent en auth metadata:', authError)
      }

      // 3. Sincronizar estado local en el store
      set((state) => ({
        myProfile: state.myProfile ? { ...state.myProfile, intent } : null,
      }))

      return { error: null }
    } catch (err: any) {
      captureAppError(err, 'update_my_intent_unexpected')
      return { error: err.message || 'Error inesperado al actualizar la intención.' }
    }
  }
}))
