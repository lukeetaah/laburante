import { supabase } from '@/lib/supabase'
import {
  resolveAdminMfaState,
  type AdminMfaState,
  type AdminMfaStatus,
  type TotpFactorSummary,
} from '@/lib/admin-mfa-state'

export { resolveAdminMfaState, type AdminMfaState, type AdminMfaStatus, type TotpFactorSummary }

export interface AdminSecurityEvent {
  id: string
  admin_user_id: string
  event_type: string
  result: 'success' | 'failure'
  session_id: string | null
  aal_level: string | null
  ip_address: string | null
  user_agent: string | null
  created_at: string
}

export const SECURITY_EVENT_LABELS: Record<string, string> = {
  login_success: 'Inicio de sesión',
  logout: 'Cierre de sesión',
  admin_panel_access: 'Acceso al panel Admin',
  aal1_blocked_attempt: 'Bloqueo AAL1 (sin MFA)',
  mfa_enrolled: 'Factor TOTP activado',
  mfa_verified: 'Verificación MFA exitosa',
  mfa_unenrolled: 'Factor TOTP revocado',
  mfa_challenge_failed: 'Código MFA fallido',
  password_changed: 'Cambio de contraseña',
  sessions_revoked_others: 'Cierre de otras sesiones',
  recovery_codes_regenerated: 'Códigos de recuperación regenerados',
  recovery_code_used: 'Uso de código de recuperación',
  recovery_code_failed: 'Código de recuperación inválido',
}

export async function getAdminMfaState(): Promise<AdminMfaState> {
  const [aalRes, factorsRes] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.auth.mfa.listFactors(),
  ])

  if (aalRes.error || factorsRes.error) {
    return {
      status: 'error',
      currentLevel: null,
      nextLevel: null,
      verifiedFactors: [],
      unverifiedFactors: [],
    }
  }

  return resolveAdminMfaState(aalRes.data, factorsRes.data)
}

export async function recordAdminSecurityEvent(
  eventType: string,
  result: 'success' | 'failure' = 'success',
  metadata?: { note?: string },
) {
  try {
    const { data, error } = await supabase.functions.invoke('admin-security-audit', {
      body: {
        action: 'record_event',
        event_type: eventType,
        result,
        metadata,
      },
    })
    if (error) return { ok: false, error: error.message }
    return { ok: true, data }
  } catch {
    return { ok: false }
  }
}

export async function fetchAdminSecurityEvents(params: {
  page: number
  pageSize?: number
  eventType?: string
  result?: 'all' | 'success' | 'failure'
  dateFrom?: string
}) {
  const { data, error } = await supabase.functions.invoke('admin-security-audit', {
    body: {
      action: 'list_events',
      page: params.page,
      page_size: params.pageSize || 20,
      event_type: params.eventType || 'all',
      result: params.result === 'all' ? undefined : params.result,
      date_from: params.dateFrom || undefined,
    },
  })
  if (error || !data) {
    throw new Error(error?.message || 'No se pudo cargar el historial de seguridad.')
  }
  return data as {
    events: AdminSecurityEvent[]
    total: number
    current_session_id: string | null
    aal: string | null
  }
}

export async function fetchRecoveryCodesStatus(): Promise<number | null> {
  const { data, error } = await supabase.functions.invoke('admin-security-audit', {
    body: { action: 'get_recovery_codes_status' },
  })
  if (error || typeof data?.remaining_count !== 'number') return null
  return data.remaining_count
}

export async function generateAdminRecoveryCodes(): Promise<string[]> {
  const { data, error } = await supabase.functions.invoke('admin-security-audit', {
    body: { action: 'generate_recovery_codes' },
  })
  if (error || !Array.isArray(data?.codes)) {
    throw new Error(error?.message || 'No se pudieron generar los códigos de recuperación.')
  }
  return data.codes as string[]
}

export async function verifyAdminRecoveryCode(code: string): Promise<boolean> {
  const { data, error } = await supabase.functions.invoke('admin-security-audit', {
    body: { action: 'verify_recovery_code', code },
  })
  if (error || !data?.recovered) {
    throw new Error('Código de recuperación inválido o ya utilizado.')
  }
  return true
}

export function formatSecurityDateAr(iso: string): string {
  try {
    return new Intl.DateTimeFormat('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

export function formatSecurityDateUtc(iso: string): string {
  try {
    return new Date(iso).toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
  } catch {
    return iso
  }
}
