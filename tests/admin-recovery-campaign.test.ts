import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const root = process.cwd()
const campaign = readFileSync(join(root, 'supabase/functions/admin-reactivation-campaign/index.ts'), 'utf8')
const email = readFileSync(join(root, 'supabase/functions/send-notification-email/index.ts'), 'utf8')
const adminPage = readFileSync(join(root, 'src/pages/Admin.tsx'), 'utf8')

test('recovery campaign has separate production audiences and preview recipients', () => {
  assert.match(campaign, /auth_without_profile/)
  assert.match(campaign, /profile_incomplete/)
  assert.match(campaign, /recipients:/)
  assert.match(campaign, /email_excluded_by_preference/)
  assert.match(campaign, /admin-recovery:\$\{audience\}:\$\{user\.id\}/)
  assert.match(campaign, /http:\/\/localhost:5173/)
  assert.match(campaign, /traceparent/)
  assert.match(campaign, /Tu perfil te está esperando en LABURANTE/)
  assert.match(campaign, /Podés completar tu perfil en LABURANTE/)
  assert.match(adminPage, /handlePreviewReactivationCampaign\('auth_without_profile'\)/)
  assert.match(adminPage, /handlePreviewReactivationCampaign\('profile_incomplete'\)/)
  assert.match(adminPage, /audience: reactivationCampaign\.audience/)
  assert.match(campaign, /audience_required/)
})

test('email delivery supports Auth-only recovery accounts and remains idempotent', () => {
  assert.match(email, /isAdminProfileRecovery/)
  assert.match(email, /getUserById\(notification\.user_id\)/)
  assert.match(email, /claim_notification_email_delivery/)
  assert.match(email, /Idempotency-Key.*notification\//)
  assert.match(email, /Continuar mi perfil/)
})
