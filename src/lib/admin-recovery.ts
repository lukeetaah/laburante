export type AdminRecoveryCategory =
  | 'auth_without_profile'
  | 'profile_partially_loaded'
  | 'whatsapp_verified_profile_incomplete'
  | 'profile_complete_card_pending'
  | 'inconsistent_record'

export interface AdminAuthAccountRow {
  user_id: string
  created_at: string
  email_confirmed_at?: string | null
  has_profile?: boolean
  name?: string | null
  status?: string | null
}

export interface AdminRecoveryProfile {
  id: string
  name?: string | null
  slug?: string | null
  status?: string | null
  completion_percent?: number | null
  whatsapp_verified?: boolean | null
  card_visibility_status?: string | null
  updated_at?: string | null
  created_at?: string | null
}

export interface AdminRecoveryRow {
  userId: string
  name: string
  createdAt: string
  lastActivityAt: string
  emailConfirmed: boolean
  hasProfile: boolean
  basicInfoLoaded: boolean
  professionalInfoLoaded: boolean
  whatsappVerified: boolean
  cardCreated: boolean
  cardPublished: boolean
  category: AdminRecoveryCategory
  stage: string
}

export interface AdminRecoverySummary {
  rows: AdminRecoveryRow[]
  counts: Record<AdminRecoveryCategory, number>
}

const EMPTY_COUNTS: Record<AdminRecoveryCategory, number> = {
  auth_without_profile: 0,
  profile_partially_loaded: 0,
  whatsapp_verified_profile_incomplete: 0,
  profile_complete_card_pending: 0,
  inconsistent_record: 0,
}

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0
}

function categoryFor(profile: AdminRecoveryProfile | null, authRow: AdminAuthAccountRow): AdminRecoveryCategory | null {
  if (!profile) return 'auth_without_profile'

  const completion = Number(profile.completion_percent)
  const complete = Number.isFinite(completion) && completion >= 100
  const whatsappVerified = profile.whatsapp_verified === true
  const cardPublished = profile.card_visibility_status === 'published'
  const cardCreated = Boolean(profile.card_visibility_status && profile.card_visibility_status !== 'not_created')

  if (!complete && whatsappVerified) return 'whatsapp_verified_profile_incomplete'
  if (!complete) return 'profile_partially_loaded'
  if (!cardPublished) return 'profile_complete_card_pending'
  return null
}

export function classifyAdminRecovery(
  authRows: AdminAuthAccountRow[],
  profiles: AdminRecoveryProfile[],
  profilesWithoutAuth: string[] = [],
): AdminRecoverySummary {
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]))
  const counts = { ...EMPTY_COUNTS }
  const rows: AdminRecoveryRow[] = []

  for (const authRow of authRows) {
    const profile = profileById.get(authRow.user_id) || null
    const category = categoryFor(profile, authRow)
    if (!category) continue

    const completion = Number(profile?.completion_percent)
    const basicInfoLoaded = Boolean(profile && hasText(profile.name))
    const cardCreated = Boolean(profile?.card_visibility_status && profile.card_visibility_status !== 'not_created')
    const cardPublished = profile?.card_visibility_status === 'published'
    const createdAt = authRow.created_at || profile?.created_at || ''
    const lastActivityAt = profile?.updated_at || createdAt

    counts[category] += 1
    rows.push({
      userId: authRow.user_id,
      name: profile?.name || authRow.name || 'Sin nombre informado',
      createdAt,
      lastActivityAt,
      emailConfirmed: Boolean(authRow.email_confirmed_at),
      hasProfile: Boolean(profile),
      basicInfoLoaded,
      professionalInfoLoaded: Boolean(profile && Number.isFinite(completion) && completion >= 60),
      whatsappVerified: profile?.whatsapp_verified === true,
      cardCreated,
      cardPublished,
      category,
      stage: category === 'auth_without_profile'
        ? 'Perfil pendiente de iniciar'
        : category === 'whatsapp_verified_profile_incomplete'
          ? 'Perfil incompleto después de verificar WhatsApp'
          : category === 'profile_complete_card_pending'
            ? 'Tarjeta digital pendiente'
            : 'Perfil parcialmente cargado',
    })
  }

  for (const profileId of profilesWithoutAuth) {
    if (rows.some((row) => row.userId === profileId)) continue
    counts.inconsistent_record += 1
    const profile = profileById.get(profileId)
    rows.push({
      userId: profileId,
      name: profile?.name || 'Registro inconsistente',
      createdAt: profile?.created_at || '',
      lastActivityAt: profile?.updated_at || profile?.created_at || '',
      emailConfirmed: false,
      hasProfile: true,
      basicInfoLoaded: Boolean(profile && hasText(profile.name)),
      professionalInfoLoaded: Boolean(profile && Number(profile.completion_percent) >= 60),
      whatsappVerified: profile?.whatsapp_verified === true,
      cardCreated: Boolean(profile?.card_visibility_status && profile.card_visibility_status !== 'not_created'),
      cardPublished: profile?.card_visibility_status === 'published',
      category: 'inconsistent_record',
      stage: 'Requiere investigación administrativa',
    })
  }

  rows.sort((a, b) => new Date(b.lastActivityAt || b.createdAt || 0).getTime() - new Date(a.lastActivityAt || a.createdAt || 0).getTime())
  return { rows, counts }
}

export function describeAdminRecoveryCategory(category: AdminRecoveryCategory): string {
  switch (category) {
    case 'auth_without_profile': return 'Cuenta Auth sin perfil'
    case 'profile_partially_loaded': return 'Perfil parcialmente cargado'
    case 'whatsapp_verified_profile_incomplete': return 'WhatsApp verificado, perfil incompleto'
    case 'profile_complete_card_pending': return 'Perfil completo, tarjeta pendiente'
    case 'inconsistent_record': return 'Registro inconsistente'
  }
}
