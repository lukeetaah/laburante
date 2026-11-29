export type AdminMfaStatus = 'loading' | 'unconfigured' | 'needs_aal2' | 'verified_aal2' | 'error'

export interface TotpFactorSummary {
  id: string
  friendlyName: string
  status: string
  createdAt?: string
}

export interface AdminMfaState {
  status: AdminMfaStatus
  currentLevel: string | null
  nextLevel: string | null
  verifiedFactors: TotpFactorSummary[]
  unverifiedFactors: TotpFactorSummary[]
}

export function resolveAdminMfaState(
  aalData: { currentLevel?: string | null; nextLevel?: string | null } | null | undefined,
  factorsData: { totp?: Array<any>; all?: Array<any> } | null | undefined,
): AdminMfaState {
  const allTotp = Array.isArray(factorsData?.totp)
    ? factorsData.totp
    : Array.isArray(factorsData?.all)
      ? factorsData.all.filter((f) => f?.factor_type === 'totp')
      : []

  const mapped: TotpFactorSummary[] = allTotp.map((f) => ({
    id: String(f.id),
    friendlyName: String(f.friendly_name || 'Autenticador TOTP'),
    status: String(f.status || 'unverified'),
    createdAt: typeof f.created_at === 'string' ? f.created_at : undefined,
  }))

  const verifiedFactors = mapped.filter((f) => f.status === 'verified')
  const unverifiedFactors = mapped.filter((f) => f.status !== 'verified')
  const currentLevel = aalData?.currentLevel || null
  const nextLevel = aalData?.nextLevel || null

  let status: AdminMfaStatus = 'unconfigured'
  if (verifiedFactors.length > 0 || nextLevel === 'aal2') {
    status = currentLevel === 'aal2' ? 'verified_aal2' : 'needs_aal2'
  }

  return {
    status,
    currentLevel,
    nextLevel,
    verifiedFactors,
    unverifiedFactors,
  }
}
