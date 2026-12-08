import { supabase } from '@/lib/supabase'
import { captureAppError } from '@/lib/sentry'
import {
  buildEmailPreferenceResult,
  describeEmailPreferenceError,
  type EmailPreferenceResult,
} from '@/lib/notification-preference-status'

export async function loadEmailNotificationPreference(userId: string): Promise<EmailPreferenceResult> {
  try {
    const { data, error } = await (supabase.from('notification_preferences') as any)
      .select('email_notifications_enabled')
      .eq('user_id', userId)
      .maybeSingle()

    const result = buildEmailPreferenceResult(data, error)
    if (result.status !== 'found' && result.status !== 'missing' && error) {
      captureAppError(error, 'notification_preferences_load', {
        stage: 'postgrest_query',
        resource: 'notification_preferences',
        errorCode: error.code || result.status,
      })
    }
    return result
  } catch (error: any) {
    captureAppError(error, 'notification_preferences_load', {
      stage: 'postgrest_query',
      resource: 'notification_preferences',
      errorCode: error?.code || 'notification_preferences_exception',
    })
    return { enabled: true, status: 'temporary_error', error: error?.message || 'No se pudo consultar la preferencia de emails.' }
  }
}

export async function loadEmailNotificationsEnabled(userId: string) {
  const result = await loadEmailNotificationPreference(userId)
  return result.enabled
}

export async function saveEmailNotificationsEnabled(userId: string, enabled: boolean) {
  try {
    const { error } = await (supabase.from('notification_preferences') as any)
      .upsert({ user_id: userId, email_notifications_enabled: enabled, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })

    if (!error) return { error: null }
    captureAppError(error, 'notification_preferences_save', {
      stage: 'postgrest_query',
      resource: 'notification_preferences',
      errorCode: error.code || 'notification_preferences_save_error',
    })
    const status = buildEmailPreferenceResult(null, error).status
    return { error: describeEmailPreferenceError(status as 'permission_denied' | 'table_missing' | 'temporary_error') }
  } catch (error: any) {
    captureAppError(error, 'notification_preferences_save', {
      stage: 'postgrest_query',
      resource: 'notification_preferences',
      errorCode: error?.code || 'notification_preferences_save_exception',
    })
    return { error: error?.message || 'No se pudo guardar la preferencia de emails.' }
  }
}
