/**
 * La tarjeta pública solo aparece si la RPC por lote confirmó que existe una
 * tarjeta activa y visible. Nunca inferimos su existencia desde el slug.
 */
export function shouldShowProfileCardQr(profile: {
  status?: string | null
  intent?: string | null
  account_type?: string | null
  public_card_key?: string | null
}): boolean {
  if (!profile || profile.status !== 'activo') return false
  if (profile.account_type === 'empresa' || profile.intent === 'buscar') return false
  return Boolean(profile.public_card_key?.trim())
}
