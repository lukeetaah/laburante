import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveAdminMfaState } from '../src/lib/admin-mfa-state.ts'
import { hasValidBinarySignature, uploadProfileAsset } from '../src/lib/profile-asset-upload.ts'

const ROOT = join(import.meta.dirname, '..')
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8')

// ---------------------------------------------------------------------------
// 1. MFA: Estados AAL1, AAL2, factor no verificado y factor revocado
// ---------------------------------------------------------------------------

test('MFA: usuario AAL1 con factor verificado queda en needs_aal2 (bloqueado)', () => {
  const state = resolveAdminMfaState(
    { currentLevel: 'aal1', nextLevel: 'aal2' },
    { totp: [{ id: 'f1', factor_type: 'totp', status: 'verified', friendly_name: 'Celular' }] },
  )
  assert.equal(state.status, 'needs_aal2')
  assert.equal(state.verifiedFactors.length, 1)
})

test('MFA: usuario AAL2 con factor verificado queda en verified_aal2', () => {
  const state = resolveAdminMfaState(
    { currentLevel: 'aal2', nextLevel: 'aal2' },
    { totp: [{ id: 'f1', factor_type: 'totp', status: 'verified', friendly_name: 'Celular' }] },
  )
  assert.equal(state.status, 'verified_aal2')
})

test('MFA: factor no verificado (enroll incompleto) no activa bloqueo falso', () => {
  const state = resolveAdminMfaState(
    { currentLevel: 'aal1', nextLevel: 'aal1' },
    { totp: [{ id: 'f1', factor_type: 'totp', status: 'unverified' }] },
  )
  assert.equal(state.status, 'unconfigured')
  assert.equal(state.verifiedFactors.length, 0)
  assert.equal(state.unverifiedFactors.length, 1)
})

test('MFA: factor revocado (lista vacía y nextLevel aal1) vuelve a unconfigured', () => {
  const state = resolveAdminMfaState(
    { currentLevel: 'aal1', nextLevel: 'aal1' },
    { totp: [] },
  )
  assert.equal(state.status, 'unconfigured')
})

test('MFA: Admin.tsx bloquea carga de datos y renderiza AdminMfaGate cuando status === needs_aal2', () => {
  const adminSrc = read('src/pages/Admin.tsx')
  assert.match(adminSrc, /if \(mfaState\.status === 'needs_aal2'\)[\s\S]*<AdminMfaGate/)
  assert.match(adminSrc, /state\.status === 'verified_aal2' \|\| state\.status === 'unconfigured'[\s\S]*loadData\(\)/)
  assert.match(adminSrc, /state\.status === 'needs_aal2'[\s\S]*aal1_blocked_attempt/)
})

test('MFA Backend: Edge Functions administrativas exigen AAL2 cuando hay factor MFA verificado', () => {
  const shared = read('supabase/functions/_shared/admin-auth.ts')
  assert.match(shared, /hasVerifiedMfa && aal !== 'aal2'/)
  assert.match(shared, /mfa_aal2_required/)

  for (const fn of [
    'supabase/functions/admin-user-activity/index.ts',
    'supabase/functions/admin-update-user-credentials/index.ts',
    'supabase/functions/admin-profile-presence/index.ts',
    'supabase/functions/admin-delete-account/index.ts',
    'supabase/functions/admin-auth-resend/index.ts',
    'supabase/functions/admin-reactivation-campaign/index.ts',
    'supabase/functions/admin-security-audit/index.ts',
  ]) {
    const src = read(fn)
    assert.ok(
      src.includes('verifyAdminSession') || src.includes('mfa_aal2_required'),
      `${fn} debe exigir AAL2 cuando el admin tiene MFA inscripto`,
    )
  }
})

test('MFA PostgreSQL: is_admin_with_mfa() verifica app_metadata + auth.mfa_factors + jwt aal2', () => {
  const sql = read('supabase/migrations/20261129160000_admin_mfa_security_audit_and_storage_hardening.sql')
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.is_admin_with_mfa\(\)/)
  assert.match(sql, /app_metadata' ->> 'role'[\s\S]*?<> 'admin'/)
  assert.match(sql, /FROM auth\.mfa_factors f[\s\S]*f\.status = 'verified'/)
  assert.match(sql, /RETURN v_aal = 'aal2'/)
  assert.match(sql, /public\.admin_cleanup_anonymous_reviews[\s\S]*is_admin_with_mfa\(\)/)
  assert.match(sql, /public\.admin_get_user_email[\s\S]*is_admin_with_mfa\(\)/)
  assert.match(sql, /public\.admin_set_company_plan[\s\S]*is_admin_with_mfa\(\)/)
})

// ---------------------------------------------------------------------------
// 2. Recuperación y protección de códigos
// ---------------------------------------------------------------------------

test('Recuperación: admin_recovery_codes niega acceso cliente y guarda solo SHA-256', () => {
  const sql = read('supabase/migrations/20261129160000_admin_mfa_security_audit_and_storage_hardening.sql')
  assert.match(sql, /REVOKE ALL ON TABLE public\.admin_recovery_codes FROM PUBLIC, anon, authenticated/)
  assert.match(sql, /CREATE POLICY "Deny client access to admin_recovery_codes"[\s\S]*USING \(false\)/)

  const auditFn = read('supabase/functions/admin-security-audit/index.ts')
  assert.match(auditFn, /crypto\.subtle\.digest\('SHA-256'/)
  assert.match(auditFn, /code_hash/)
  assert.doesNotMatch(auditFn, /plain_code|recovery_code_plain/)
})

// ---------------------------------------------------------------------------
// 3. Storage: pruebas funcionales reales de firma binaria, tamaño y políticas SQL
// ---------------------------------------------------------------------------

test('Storage: hasValidBinarySignature acepta PNG, JPEG, WebP y PDF reales y rechaza falsificaciones', async () => {
  // PNG válido
  assert.equal(
    hasValidBinarySignature(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]), 'photo', 'image/png'),
    true,
  )
  // JPEG válido
  assert.equal(
    hasValidBinarySignature(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'photo', 'image/jpeg'),
    true,
  )
  // WebP válido
  assert.equal(
    hasValidBinarySignature(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]), 'photo', 'image/webp'),
    true,
  )
  // HTML disfrazado de PNG
  const fakeHtml = new TextEncoder().encode('<html><script>alert(1)</script></html>')
  assert.equal(hasValidBinarySignature(fakeHtml, 'photo', 'image/png'), false)

  // PDF válido
  assert.equal(
    hasValidBinarySignature(new TextEncoder().encode('%PDF-1.7\n'), 'resume', 'application/pdf'),
    true,
  )
  // HTML disfrazado de TXT
  assert.equal(
    hasValidBinarySignature(new TextEncoder().encode('<!doctype html><script>alert(1)</script>'), 'resume', 'text/plain'),
    false,
  )
  // Archivo con null byte disfrazado de CSV
  assert.equal(
    hasValidBinarySignature(new Uint8Array([0x41, 0x00, 0x42]), 'resume', 'text/csv'),
    false,
  )
})

test('Storage: uploadProfileAsset rechaza archivo sobredimensionado y contenido falsificado antes de subir', async () => {
  let called = false
  const storage = {
    from: () => ({
      upload: async () => {
        called = true
        return { error: null }
      },
    }),
  }

  // Sobredimensionado (> 5MB)
  await assert.rejects(
    uploadProfileAsset({
      file: { name: 'grande.jpg', type: 'image/jpeg', size: 6 * 1024 * 1024 },
      kind: 'photo',
      userId: 'user-1',
      existingUrl: '',
      storage,
    }),
    (err: any) => err._code === 'size_exceeded',
  )

  // Firma binaria falsa
  await assert.rejects(
    uploadProfileAsset({
      file: {
        name: 'falsa.png',
        type: 'image/png',
        size: 32,
        arrayBuffer: async () => new TextEncoder().encode('<svg onload=alert(1)>').buffer,
      },
      kind: 'photo',
      userId: 'user-1',
      existingUrl: '',
      storage,
    }),
    (err: any) => err._code === 'invalid_binary_signature',
  )

  assert.equal(called, false)
})

test('Storage PostgreSQL: exige extensión válida en nombre de archivo para evitar MIME spoofing directo', () => {
  const sql = read('supabase/migrations/20261129160000_admin_mfa_security_audit_and_storage_hardening.sql')
  assert.match(sql, /photo-\[\^\/\]\+\\\.\(jpg\|jpeg\|png\|webp\)\$/)
  assert.match(sql, /resume-\[\^\/\]\+\\\.\(pdf\|doc\|docx\|csv\|txt\)\$/)
})

// ---------------------------------------------------------------------------
// 4. Auditoría inmutable y alertas deduplicadas
// ---------------------------------------------------------------------------

test('Auditoría: admin_security_events es inmutable (sin UPDATE/DELETE) y exige is_admin_with_mfa()', () => {
  const sql = read('supabase/migrations/20261129160000_admin_mfa_security_audit_and_storage_hardening.sql')
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/)
  assert.match(sql, /REVOKE ALL ON TABLE public\.admin_security_events FROM PUBLIC, anon, authenticated/)
  assert.match(sql, /GRANT SELECT ON TABLE public\.admin_security_events TO authenticated/)
  assert.match(sql, /BEFORE UPDATE OR DELETE ON public\.admin_security_events/)
  assert.match(sql, /admin_security_events_immutable/)
})

test('Alertas: admin-security-audit deduplica por session_id para no alertar en renovación de token', () => {
  const auditFn = read('supabase/functions/admin-security-audit/index.ts')
  assert.match(auditFn, /\.eq\('session_id', ctx\.sessionId\)/)
  assert.match(auditFn, /isNewSessionOrDevice/)
  assert.match(auditFn, /maskIp\(params\.ipAddress\)/)
})
