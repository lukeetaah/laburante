const UNSAFE_PROTOCOL_RE = /^(javascript|data|vbscript|file):/i

/**
 * Devuelve la URL canónica y permanente de la tarjeta digital.
 */
export function getCanonicalCardUrl(identifier: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://laburante.ar'
  return `${origin}/t/${encodeURIComponent(identifier)}`
}

/**
 * Determina si una tarjeta de resultado de búsqueda debe mostrar el código QR individual.
 * Exige perfil activo, cuenta que ofrece trabajo/servicios y card_key público habilitado.
 */
export function shouldShowProfileCardQr(profile: {
  status?: string | null
  intent?: string | null
  account_type?: string | null
  public_card_key?: string | null
}): boolean {
  if (!profile) return false
  if (profile.status !== 'activo') return false
  if (profile.account_type === 'empresa') return false
  if (profile.intent === 'buscar') return false
  return Boolean(profile.public_card_key && profile.public_card_key.trim().length > 0)
}

/**
 * Construye y valida enlaces de contacto directo para evitar protocolos inseguros (javascript:, data:, etc.).
 */
export function getDigitalCardContactHref(type: string, value: string): string | undefined {
  const clean = value.trim()
  if (!clean || UNSAFE_PROTOCOL_RE.test(clean)) return undefined
  switch (type) {
    case 'whatsapp': {
      const digits = clean.replace(/\D/g, '')
      return digits ? `https://wa.me/${digits}` : undefined
    }
    case 'telefono': {
      const phone = clean.replace(/[^\d+]/g, '')
      return phone ? `tel:${phone}` : undefined
    }
    case 'email':
      return clean.includes('@') && !/\s/.test(clean) ? `mailto:${clean}` : undefined
    case 'web':
    case 'portfolio': {
      if (/^[a-z][a-z0-9+.-]*:/i.test(clean) && !/^https?:/i.test(clean)) {
        return undefined
      }
      return /^https?:\/\//i.test(clean) ? clean : `https://${clean}`
    }
    case 'instagram': {
      const handle = clean.replace(/^@/, '').trim()
      return handle && !/[:\s]/.test(handle) ? `https://instagram.com/${encodeURIComponent(handle)}` : undefined
    }
    case 'linkedin': {
      if (/^[a-z][a-z0-9+.-]*:/i.test(clean) && !/^https?:/i.test(clean)) {
        return undefined
      }
      return /^https?:\/\//i.test(clean) ? clean : `https://linkedin.com/in/${encodeURIComponent(clean)}`
    }
    default:
      return undefined
  }
}
