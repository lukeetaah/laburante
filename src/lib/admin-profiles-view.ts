import type { AdminAuthActivityStatus } from './auth-activity.ts'

export type AdminProfileVisibilityStatus = 'visible' | 'paused' | 'suspended' | 'other'

export type AdminCardVisibilityStatus =
  | 'published'
  | 'draft'
  | 'disabled'
  | 'unavailable_profile_status'
  | 'not_created'
  | 'error'

export type AdminLastLoginFilter =
  | 'todos'
  | 'ultimos_7_dias'
  | 'ultimos_30_dias'
  | 'ultimos_90_dias'
  | 'mas_30_dias'
  | 'nunca'

export type AdminProfilesSort =
  | 'created_recent'
  | 'created_old'
  | 'signin_recent'
  | 'signin_old'

export type AdminProfileVisibilityFilter =
  | 'todos'
  | 'visible'
  | 'no_visible'
  | 'pausado'
  | 'suspendido'

export type AdminCardVisibilityFilter =
  | 'todos'
  | 'publicada'
  | 'sin_tarjeta'
  | 'en_preparacion'
  | 'deshabilitada'
  | 'no_disponible_por_perfil'
  | 'error'

export interface CardRecordForAdmin {
  card_key?: string | null
  config?: { enabled?: boolean } | null
}

const DAY_MS = 24 * 60 * 60 * 1000

export function classifyProfileVisibility(status: string | null | undefined): AdminProfileVisibilityStatus {
  if (status === 'activo') return 'visible'
  if (status === 'oculto') return 'paused'
  if (status === 'suspendido') return 'suspended'
  return 'other'
}

export function classifyCardVisibility(
  profileStatus: string | null | undefined,
  cardRecord: CardRecordForAdmin | null | undefined,
  cardFetchError?: string | null
): AdminCardVisibilityStatus {
  if (cardFetchError) return 'error'
  if (!cardRecord) return 'not_created'
  if (cardRecord.config?.enabled === false) return 'disabled'
  if (!cardRecord.card_key || !cardRecord.card_key.trim()) return 'draft'
  if (profileStatus !== 'activo') return 'unavailable_profile_status'
  return 'published'
}

export function matchesLastLoginFilter(
  authStatus: AdminAuthActivityStatus,
  lastSignInAt: string | null | undefined,
  filter: AdminLastLoginFilter,
  now = Date.now()
): boolean {
  if (filter === 'todos') return true
  if (filter === 'nunca') return authStatus === 'never'

  const parsed = lastSignInAt ? new Date(lastSignInAt).getTime() : 0
  const hasTimestamp = authStatus === 'available' && Number.isFinite(parsed) && parsed > 0

  if (filter === 'ultimos_7_dias') {
    return hasTimestamp && now - parsed <= 7 * DAY_MS
  }
  if (filter === 'ultimos_30_dias') {
    return hasTimestamp && now - parsed <= 30 * DAY_MS
  }
  if (filter === 'ultimos_90_dias') {
    return hasTimestamp && now - parsed <= 90 * DAY_MS
  }
  if (filter === 'mas_30_dias') {
    return authStatus === 'never' || (hasTimestamp && now - parsed >= 30 * DAY_MS)
  }
  return true
}

export function matchesProfileVisibilityFilter(
  visibility: AdminProfileVisibilityStatus,
  filter: AdminProfileVisibilityFilter
): boolean {
  if (filter === 'todos') return true
  if (filter === 'visible') return visibility === 'visible'
  if (filter === 'no_visible') return visibility !== 'visible'
  if (filter === 'pausado') return visibility === 'paused'
  if (filter === 'suspendido') return visibility === 'suspended'
  return true
}

export function matchesCardVisibilityFilter(
  cardStatus: AdminCardVisibilityStatus,
  filter: AdminCardVisibilityFilter
): boolean {
  if (filter === 'todos') return true
  if (filter === 'publicada') return cardStatus === 'published'
  if (filter === 'sin_tarjeta') return cardStatus === 'not_created'
  if (filter === 'en_preparacion') return cardStatus === 'draft'
  if (filter === 'deshabilitada') return cardStatus === 'disabled'
  if (filter === 'no_disponible_por_perfil') return cardStatus === 'unavailable_profile_status'
  if (filter === 'error') return cardStatus === 'error'
  return true
}

export interface SortableAdminProfile {
  id: string
  auth_created_at?: string | null
  created_at?: string | null
  last_sign_in_at?: string | null
}

export function sortAdminProfiles<T extends SortableAdminProfile>(
  items: T[],
  sort: AdminProfilesSort
): T[] {
  return [...items].sort((a, b) => {
    const aCreated = new Date(a.auth_created_at || a.created_at || 0).getTime() || 0
    const bCreated = new Date(b.auth_created_at || b.created_at || 0).getTime() || 0
    const aLogin = a.last_sign_in_at ? new Date(a.last_sign_in_at).getTime() : 0
    const bLogin = b.last_sign_in_at ? new Date(b.last_sign_in_at).getTime() : 0

    let primary = 0
    if (sort === 'created_recent') {
      primary = bCreated - aCreated
    } else if (sort === 'created_old') {
      primary = aCreated - bCreated
    } else if (sort === 'signin_recent') {
      primary = bLogin - aLogin
    } else if (sort === 'signin_old') {
      if (aLogin === 0 && bLogin === 0) primary = 0
      else if (aLogin === 0) primary = 1
      else if (bLogin === 0) primary = -1
      else primary = aLogin - bLogin
    }

    if (primary !== 0) return primary
    const secondary = bCreated - aCreated
    return secondary !== 0 ? secondary : String(a.id).localeCompare(String(b.id))
  })
}

export function paginateAdminProfiles<T>(items: T[], page: number, pageSize: number): T[] {
  const safePage = Math.max(1, page)
  const safeSize = Math.max(1, pageSize)
  return items.slice((safePage - 1) * safeSize, safePage * safeSize)
}

export function describeProfileVisibility(status: AdminProfileVisibilityStatus): string {
  switch (status) {
    case 'visible':
      return 'Perfil visible'
    case 'paused':
      return 'Perfil pausado'
    case 'suspended':
      return 'Perfil suspendido'
    default:
      return 'Estado no visible'
  }
}

export function describeCardVisibility(status: AdminCardVisibilityStatus): string {
  switch (status) {
    case 'published':
      return 'Tarjeta publicada'
    case 'draft':
      return 'Tarjeta en preparación'
    case 'disabled':
      return 'Tarjeta deshabilitada'
    case 'unavailable_profile_status':
      return 'Tarjeta no visible (perfil pausado)'
    case 'error':
      return 'Error al consultar tarjeta'
    case 'not_created':
    default:
      return 'Sin tarjeta'
  }
}
