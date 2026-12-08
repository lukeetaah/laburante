export type EmailPreferenceStatus = 'found' | 'missing' | 'permission_denied' | 'table_missing' | 'temporary_error'

export type EmailPreferenceResult = {
  enabled: boolean
  status: EmailPreferenceStatus
  error: string | null
}

const TABLE_MISSING_RE = /relation .*notification_preferences.*does not exist|Could not find the table .*notification_preferences|schema cache.*notification_preferences/i

export function classifyEmailPreferenceError(error: { code?: string | null; message?: string | null } | null | undefined): EmailPreferenceStatus {
  if (!error) return 'missing'
  if (error.code === '42501' || /permission denied for table notification_preferences/i.test(error.message || '')) return 'permission_denied'
  if (error.code === '42P01' || TABLE_MISSING_RE.test(error.message || '')) return 'table_missing'
  return 'temporary_error'
}

export function buildEmailPreferenceResult(data: { email_notifications_enabled?: boolean | null } | null, error?: { code?: string | null; message?: string | null } | null): EmailPreferenceResult {
  if (!error) return { enabled: data?.email_notifications_enabled !== false, status: data ? 'found' : 'missing', error: null }
  const status = classifyEmailPreferenceError(error)
  return { enabled: true, status, error: error.message || 'No se pudo consultar la preferencia de emails.' }
}

export function describeEmailPreferenceError(status: Exclude<EmailPreferenceStatus, 'found' | 'missing'>) {
  if (status === 'permission_denied') return 'No se pudo consultar la preferencia de emails por permisos. El valor predeterminado sigue habilitado.'
  if (status === 'table_missing') return 'La configuración de emails todavía no está disponible. El valor predeterminado sigue habilitado.'
  return 'No se pudo consultar la preferencia de emails. El valor predeterminado sigue habilitado.'
}
