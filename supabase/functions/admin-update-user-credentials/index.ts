import { adminCorsHeaders, adminJsonResponse, verifyAdminSession } from '../_shared/admin-auth.ts'
import { validateCredentialUpdate } from './validation.ts'

function headers(request: Request) {
  return adminCorsHeaders(request)
}

function json(request: Request, body: Record<string, unknown>, status = 200) {
  return adminJsonResponse(request, body, status)
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: headers(request) })
  if (request.method !== 'POST') return json(request, { error: 'method_not_allowed' }, 405)

  const ctx = await verifyAdminSession(request)
  if (!ctx.ok) return json(request, { error: ctx.error }, ctx.status)
  const authData = { user: ctx.user }

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return json(request, { error: 'invalid_json' }, 400)
  }

  const update = validateCredentialUpdate(body)
  if (update.error === 'invalid_target_user') return json(request, { error: update.error }, 400)
  if (update.error === 'missing_credential_change') return json(request, { error: update.error }, 400)
  if (update.error === 'weak_password') return json(request, { error: update.error }, 400)
  if (update.error === 'missing_audit_reason') return json(request, { error: update.error }, 400)

  const adminClient = ctx.adminClient
  const attributes: Record<string, unknown> = {}
  if (update.email) {
    attributes.email = update.email
    // Preserve the existing administrative behavior: an administrator
    // explicitly changing access confirms the replacement email.
    attributes.email_confirm = true
  }
  if (update.password) attributes.password = update.password

  const changedFields = [
    ...(update.email ? ['email'] : []),
    ...(update.password ? ['password'] : []),
  ]
  const { data: auditEvent, error: auditInsertError } = await adminClient.from('admin_audit_events').insert({
    actor_user_id: authData.user.id,
    action: 'admin_credentials_edit',
    entity_type: 'auth_user',
    entity_id: update.targetUserId,
    result: 'pending',
    reason: update.reason,
    changed_fields: changedFields,
    changes: {
      email_requested: Boolean(update.email),
      password_requested: Boolean(update.password),
    },
  }).select('id').single()
  if (auditInsertError || !auditEvent?.id) {
    console.error('admin_credentials_audit_pending_failed', { code: auditInsertError?.code || 'audit_insert_error' })
    return json(request, { error: 'credential_update_audit_failed' }, 502)
  }

  const { error } = await adminClient.auth.admin.updateUserById(update.targetUserId, attributes)
  if (error) {
    await adminClient.from('admin_audit_events').update({ result: 'failure' }).eq('id', auditEvent.id)
    // Do not return provider details, email addresses, or credential data.
    console.error('admin_update_user_credentials_failed', { code: error.code || 'auth_admin_error' })
    return json(request, { error: 'credential_update_failed' }, 502)
  }

  const { error: auditError } = await adminClient.from('admin_audit_events').update({ result: 'success' }).eq('id', auditEvent.id)
  if (auditError) {
    console.error('admin_credentials_audit_failed', { code: auditError.code || 'audit_insert_error' })
    return json(request, { error: 'credential_update_audit_failed' }, 502)
  }

  return json(request, {
    success: true,
    email_updated: Boolean(update.email),
    password_updated: Boolean(update.password),
  })
})
