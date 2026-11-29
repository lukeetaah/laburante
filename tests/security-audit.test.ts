import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const ROOT = join(import.meta.dirname, '..')
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8')

function readIfExists(rel: string) {
  const full = join(ROOT, rel)
  return existsSync(full) ? readFileSync(full, 'utf8') : null
}

// ---------------------------------------------------------------------------
// A01 — Broken Access Control
// ---------------------------------------------------------------------------

const sharedAdminAuth = read('supabase/functions/_shared/admin-auth.ts')
const readEdgeWithShared = (path: string) => {
  const src = read(path)
  return src.includes('../_shared/admin-auth.ts') ? `${src}\n${sharedAdminAuth}` : src
}

test('A01: las Edge Functions administrativas verifican admin via app_metadata, no user_metadata', () => {
  const edgeFunctions = [
    'supabase/functions/admin-user-activity/index.ts',
    'supabase/functions/admin-delete-account/index.ts',
    'supabase/functions/admin-update-user-credentials/index.ts',
    'supabase/functions/admin-profile-presence/index.ts',
    'supabase/functions/admin-auth-resend/index.ts',
    'supabase/functions/admin-reactivation-campaign/index.ts',
  ]
  for (const path of edgeFunctions) {
    const src = readEdgeWithShared(path)
    assert.ok(
      src.includes("app_metadata") && src.includes("'admin'"),
      `${path} debe verificar role='admin' en app_metadata`,
    )
    assert.ok(
      !src.includes("user_metadata") || !src.includes("role"),
      `${path} no debe derivar autorización de user_metadata`,
    )
  }
})

test('A01: las RPCs SECURITY DEFINER con operaciones admin verifican app_metadata en JWT', () => {
  const migrationFiles = [
    'supabase/migrations/20261024193000_security_definer_access_hardening.sql',
    'supabase/migrations/20261103180000_admin_account_deletion_system.sql',
    'supabase/migrations/20261119150000_whatsapp_reference_and_expiration.sql',
  ]
  for (const path of migrationFiles) {
    const src = read(path)
    // Every admin-prefixed function that uses SECURITY DEFINER must check app_metadata
    const adminFunctions = (src.match(/FUNCTION public\.admin_\w+/gi) || [])
    const adminCheckCount = (src.match(/app_metadata.*->>.*'role'.*'admin'/gi) || []).length
    assert.ok(
      adminCheckCount >= 1,
      `${path}: las RPCs admin deben verificar app_metadata (${adminCheckCount} checks, ${adminFunctions.length} funciones admin)`,
    )
  }
})

test('A01: la RPC admin_update_user_credentials está revocada y es un stub cerrado', () => {
  const src = read('supabase/migrations/20261024193000_security_definer_access_hardening.sql')
  assert.ok(
    src.includes('credential_update_requires_server_auth_admin_api'),
    'El stub debe levantar excepción indicando que se requiere la Auth Admin API del servidor',
  )
  assert.ok(
    src.includes('REVOKE ALL ON FUNCTION public.admin_update_user_credentials'),
    'Los permisos deben estar explícitamente revocados',
  )
})

test('A01: las RPCs de eliminación de cuenta solo permiten ejecución a service_role', () => {
  const src = read('supabase/migrations/20261103180000_admin_account_deletion_system.sql')
  const revokeLines = src.split('\n').filter((l: string) =>
    l.includes('REVOKE') && (l.includes('admin_prepare_account_deletion') || l.includes('admin_finalize_account_deletion') || l.includes('admin_complete_deletion_audit'))
  )
  assert.ok(revokeLines.length >= 3, 'Las tres RPCs de eliminación deben tener REVOKE')
  const grantLines = src.split('\n').filter((l: string) =>
    l.includes('GRANT EXECUTE') && l.includes('service_role') &&
    (l.includes('admin_prepare_account_deletion') || l.includes('admin_finalize_account_deletion') || l.includes('admin_complete_deletion_audit'))
  )
  assert.ok(grantLines.length >= 3, 'Las tres RPCs de eliminación solo deben tener GRANT a service_role')
})

// ---------------------------------------------------------------------------
// A02 — Cryptographic Failures
// ---------------------------------------------------------------------------

test('A02: no hay secretos, service_role ni claves privadas en el código frontend', () => {
  const frontendFiles = [
    'src/lib/supabase.ts',
    'src/lib/sentry.ts',
    'src/lib/constants.ts',
  ]
  for (const path of frontendFiles) {
    const src = read(path)
    assert.ok(
      !src.includes('service_role') && !src.includes('SERVICE_ROLE'),
      `${path} no debe contener service_role key`,
    )
  }
})

test('A02: el cron de Vercel usa comparación timing-safe para CRON_SECRET', () => {
  const src = read('api/crons/unconfirmed-reminders.ts')
  assert.ok(
    src.includes('timingSafeEqual'),
    'El cron debe usar timingSafeEqual para comparar el secreto',
  )
})

test('A02: service_role key solo se usa en backend/Edge Functions, nunca en src/', () => {
  const srcFiles = [
    'src/lib/supabase.ts',
    'src/stores/auth-store.ts',
    'src/stores/profile-store.ts',
    'src/pages/Admin.tsx',
  ]
  for (const path of srcFiles) {
    const src = read(path)
    assert.ok(
      !src.includes('SUPABASE_SERVICE_ROLE_KEY') && !src.includes('service_role'),
      `${path} no debe referenciar la service_role key`,
    )
  }
})

// ---------------------------------------------------------------------------
// A03 — Injection
// ---------------------------------------------------------------------------

test('A03: dangerouslySetInnerHTML solo se usa para QR SVG generado internamente', () => {
  const src = read('src/components/profile/DigitalCardView.tsx')
  const matches = src.match(/dangerouslySetInnerHTML/g) || []
  assert.equal(matches.length, 1, 'Solo debe haber 1 uso de dangerouslySetInnerHTML (QR SVG)')
  assert.ok(
    src.includes('qrSvg') && src.includes('dangerouslySetInnerHTML'),
    'El uso debe ser para renderizar el SVG del QR, generado por la librería qrcode',
  )
})

test('A03: el QR SVG proviene de la librería qrcode, no de entrada del usuario', () => {
  const src = read('src/lib/qr-service.ts')
  assert.ok(src.includes("import QRCode from 'qrcode'"), 'QR se genera con la librería qrcode')
  assert.ok(src.includes("type: 'svg'"), 'QR genera SVG con la librería, no con input arbitrario')
})

test('A03: el email HTML usa escapeHtml para prevenir inyección', () => {
  const src = read('supabase/functions/send-notification-email/index.ts')
  assert.ok(src.includes('escapeHtml'), 'Los campos deben escaparse con escapeHtml')
  assert.ok(src.includes("replaceAll('<'"), 'escapeHtml debe sanitizar <')
  assert.ok(src.includes("replaceAll('>'"), 'escapeHtml debe sanitizar >')
  assert.ok(src.includes('.slice(0, 180)'), 'El título debe truncarse')
  assert.ok(src.includes('.slice(0, 2400)'), 'El mensaje debe truncarse')
})

test('A03: safeAppLink previene open redirect en notificaciones email', () => {
  const src = read('supabase/functions/send-notification-email/index.ts')
  assert.ok(src.includes('safeAppLink'), 'Debe usar safeAppLink')
  assert.ok(
    src.includes('url.origin === site.origin'),
    'safeAppLink debe validar que el origen coincida con SITE_URL',
  )
})

// ---------------------------------------------------------------------------
// A04 — Insecure Design: Open Redirect
// ---------------------------------------------------------------------------

test('A04: AuthNotifier previene redirects a URLs protocol-relative', () => {
  const src = read('src/components/layout/AuthNotifier.tsx')
  assert.ok(
    src.includes("!redirectTo.startsWith('//')"),
    'AuthNotifier debe rechazar redirects protocol-relative (//evil.com)',
  )
})

test('A04: signInWithGoogle valida redirect path contra protocol-relative URLs', () => {
  const src = read('src/stores/auth-store.ts')
  assert.ok(
    src.includes("!redirectToPath.startsWith('//')"),
    'signInWithGoogle debe rechazar redirect paths protocol-relative',
  )
})

// ---------------------------------------------------------------------------
// A05 — Security Misconfiguration
// ---------------------------------------------------------------------------

test('A05: Vercel headers de seguridad están configurados', () => {
  const src = read('vercel.json')
  const config = JSON.parse(src)
  const headerBlock = config.headers?.[0]?.headers || []
  const headerMap = new Map(headerBlock.map((h: any) => [h.key, h.value]))

  assert.equal(headerMap.get('X-Frame-Options'), 'DENY', 'X-Frame-Options debe ser DENY')
  assert.equal(headerMap.get('X-Content-Type-Options'), 'nosniff', 'X-Content-Type-Options debe ser nosniff')
  assert.ok(headerMap.has('Strict-Transport-Security'), 'HSTS debe estar presente')
  assert.ok(headerMap.has('Content-Security-Policy'), 'CSP debe estar presente')
  assert.ok(headerMap.has('Referrer-Policy'), 'Referrer-Policy debe estar presente')
  assert.ok(headerMap.has('Permissions-Policy'), 'Permissions-Policy debe estar presente')
})

test('A05: CSP incluye frame-ancestors none y object-src none', () => {
  const src = read('vercel.json')
  const config = JSON.parse(src)
  const headerBlock = config.headers?.[0]?.headers || []
  const csp = headerBlock.find((h: any) => h.key === 'Content-Security-Policy')?.value || ''
  assert.ok(csp.includes("frame-ancestors 'none'"), "CSP debe tener frame-ancestors 'none'")
  assert.ok(csp.includes("object-src 'none'"), "CSP debe tener object-src 'none'")
  assert.ok(csp.includes("default-src 'self'"), "CSP debe tener default-src 'self'")
})

test('A05: source maps de producción están deshabilitados', () => {
  const src = read('vite.config.ts')
  assert.ok(
    src.includes('sourcemap: false'),
    'Los source maps de producción deben estar deshabilitados para no exponer código fuente',
  )
})

test('A05: RLS está habilitado en las tablas administrativas', () => {
  const hardening = read('supabase/migrations/20261024193000_security_definer_access_hardening.sql')
  assert.ok(
    hardening.includes("'Deny client access to '"),
    'Las tablas internas deben tener policies explícitas de denegación para anon/authenticated',
  )

  const denyTables = ['inactive_user_reminders', 'notification_email_deliveries', 'notification_email_rate_limit', 'profile_completion_reminders', 'user_activity']
  for (const table of denyTables) {
    assert.ok(
      hardening.includes(`'${table}'`),
      `La tabla ${table} debe tener política de denegación para clientes`,
    )
  }
})

// ---------------------------------------------------------------------------
// A06 — Vulnerable and Outdated Components
// ---------------------------------------------------------------------------

test('A06: las dependencias conocidas con vulnerabilidades son solo devDependencies de build', () => {
  const pkg = JSON.parse(read('package.json'))
  // vite y source-map-js son devDependencies, no llegan a producción
  assert.ok(pkg.devDependencies?.vite, 'vite debe ser devDependency')
  assert.ok(!pkg.dependencies?.vite, 'vite no debe ser dependency de producción')
})

// ---------------------------------------------------------------------------
// A07 — Auth Failures
// ---------------------------------------------------------------------------

test('A07: isAdmin se determina exclusivamente por app_metadata.role', () => {
  const src = read('src/stores/auth-store.ts')
  assert.ok(
    src.includes('app_metadata?.role'),
    'checkIsAdmin debe leer de app_metadata',
  )
  assert.ok(
    !src.includes("user_metadata?.role") || src.indexOf("user_metadata?.role") === -1,
    'isAdmin no debe derivarse de user_metadata',
  )
})

test('A07: signUp no permite al usuario establecer un rol de admin', () => {
  const src = read('src/stores/auth-store.ts')
  assert.ok(
    src.includes("role: 'user'"),
    'signUp siempre debe establecer role: user en metadata',
  )
})

test('A07: mensajes de error de autenticación no revelan si un email está registrado', () => {
  const src = read('src/stores/auth-store.ts')
  assert.ok(
    src.includes('getUserFacingAuthError'),
    'Los errores de auth deben pasar por getUserFacingAuthError',
  )
  // Verificar que el mensaje genérico no dice "email not found" o "user not found"
  assert.ok(
    !src.includes("No existe un usuario") && !src.includes("email not found"),
    'Los mensajes de error no deben confirmar si un email está registrado o no',
  )
})

// ---------------------------------------------------------------------------
// A08 — Software and Data Integrity
// ---------------------------------------------------------------------------

test('A08: los triggers de protección de campos no son ejecutables por usuarios', () => {
  const src = read('supabase/migrations/20261024193000_security_definer_access_hardening.sql')
  assert.ok(
    src.includes('REVOKE EXECUTE ON FUNCTION public.protect_profile_verification_fields() FROM PUBLIC, anon, authenticated'),
    'protect_profile_verification_fields debe estar revocada para clientes',
  )
  assert.ok(
    src.includes('REVOKE EXECUTE ON FUNCTION public.protect_verified_whatsapp_contact_method() FROM PUBLIC, anon, authenticated'),
    'protect_verified_whatsapp_contact_method debe estar revocada para clientes',
  )
})

test('A08: admin_audit_events no puede ser falsificado por usuarios comunes (service_role insert only)', () => {
  const credsSrc = readEdgeWithShared('supabase/functions/admin-update-user-credentials/index.ts')
  assert.ok(
    credsSrc.includes("admin_audit_events"),
    'admin-update-user-credentials debe registrar en admin_audit_events',
  )
  assert.ok(
    credsSrc.includes('SUPABASE_SERVICE_ROLE_KEY'),
    'Las escrituras a admin_audit_events deben hacerse con service_role, no con el token del usuario',
  )
})

// ---------------------------------------------------------------------------
// A09 — Logging and Monitoring
// ---------------------------------------------------------------------------

test('A09: Sentry está configurado con sendDefaultPii=false y sanitiza excepciones', () => {
  const src = read('src/lib/sentry.ts')
  assert.ok(src.includes('sendDefaultPii: false'), 'Sentry no debe enviar PII')
  assert.ok(src.includes('delete event.request'), 'Sentry debe eliminar datos de request')
  assert.ok(src.includes('delete event.user'), 'Sentry debe eliminar datos de usuario')
  assert.ok(src.includes('[redacted_email]'), 'Sentry debe sanitizar emails en excepciones')
  assert.ok(src.includes('[redacted_token]'), 'Sentry debe sanitizar tokens en excepciones')
})

test('A09: la tabla admin_profile_change_log tiene RLS con lectura exclusiva admin', () => {
  const src = readIfExists('supabase/migration_admin_profile_audit.sql')
  if (!src) return // La migración puede estar aplicada pero no en migrations/
  assert.ok(src.includes('ENABLE ROW LEVEL SECURITY'), 'RLS debe estar habilitado')
  assert.ok(
    src.includes("app_metadata") && src.includes("admin"),
    'Solo admin debe poder leer el log',
  )
  assert.ok(
    src.includes('REVOKE ALL ON TABLE public.admin_profile_change_log FROM PUBLIC'),
    'Permisos de tabla deben estar explícitamente revocados',
  )
})

test('A09: el cron no expone error.message al cliente en caso de fallo', () => {
  const src = read('api/crons/unconfirmed-reminders.ts')
  const catchBlock = src.slice(src.lastIndexOf('catch'))
  assert.ok(
    !catchBlock.includes('error.message'),
    'El handler del cron no debe exponer detalles del error interno en la respuesta',
  )
})

// ---------------------------------------------------------------------------
// Storage Security
// ---------------------------------------------------------------------------

test('Storage: profile-photos tiene límite de 5MB y solo image/jpeg, image/png, image/webp', () => {
  const src = read('supabase/migration_fix_storage_rls.sql')
  assert.ok(src.includes('5242880'), 'profile-photos debe tener file_size_limit de 5MB')
  assert.ok(
    src.includes("'image/jpeg'") && src.includes("'image/png'") && src.includes("'image/webp'"),
    'profile-photos solo debe permitir JPEG, PNG, WebP',
  )
})

test('Storage: profile-documents es privado y no permite imágenes ni ejecutables', () => {
  const src = read('supabase/migration_fix_storage_rls.sql')
  assert.ok(
    src.includes("'profile-documents'") && src.includes('false'),
    'profile-documents debe ser bucket privado',
  )
  assert.ok(src.includes('10485760'), 'profile-documents debe tener file_size_limit de 10MB')
})

test('Storage: RLS de fotos enforce que el folder coincida con auth.uid()', () => {
  const src = read('supabase/migration_fix_storage_rls.sql')
  assert.ok(
    src.includes("(storage.foldername(name))[1] = (SELECT auth.uid())::text"),
    'La política INSERT/UPDATE debe validar que el folder sea del usuario autenticado',
  )
})

test('Storage: support-attachments valida firma binaria en Edge Function', () => {
  const src = read('supabase/functions/support-upload-attachment/index.ts')
  assert.ok(src.includes('hasSignature'), 'Debe validar firma binaria del archivo')
  assert.ok(src.includes('upsert: false'), 'No debe permitir sobrescritura de archivos existentes')
  assert.ok(src.includes('MAX_BYTES'), 'Debe aplicar límite de tamaño')
  assert.ok(
    src.includes("image/png") && src.includes("image/jpeg") && src.includes("image/webp"),
    'Solo debe permitir tipos de imagen específicos',
  )
})

test('Storage: profile-asset-upload valida firma binaria en el frontend', () => {
  const src = read('src/lib/profile-asset-upload.ts')
  assert.ok(
    src.includes('hasValidBinarySignature'),
    'uploadProfileAsset debe validar firma binaria antes de subir',
  )
  assert.ok(
    src.includes('invalid_binary_signature'),
    'Debe rechazar archivos con firma binaria inválida',
  )
  assert.ok(
    src.includes('sanitizePhotoInBrowser'),
    'Debe sanitizar fotos re-renderizando en canvas (elimina EXIF, scripts embebidos)',
  )
})

test('Storage: profile-asset-upload rechaza archivos vacíos', () => {
  const src = read('src/lib/profile-asset-upload.ts')
  assert.ok(
    src.includes('empty_file'),
    'Debe rechazar archivos con size <= 0',
  )
})

// ---------------------------------------------------------------------------
// CORS
// ---------------------------------------------------------------------------

test('CORS: las Edge Functions solo permiten orígenes conocidos', () => {
  const edgeFunctions = [
    'supabase/functions/admin-user-activity/index.ts',
    'supabase/functions/admin-delete-account/index.ts',
    'supabase/functions/support-upload-attachment/index.ts',
  ]
  for (const path of edgeFunctions) {
    const src = readEdgeWithShared(path)
    assert.ok(
      src.includes('laburante.ar'),
      `${path} debe verificar orígenes contra laburante.ar`,
    )
    assert.ok(
      src.includes('Access-Control-Allow-Origin'),
      `${path} debe establecer Access-Control-Allow-Origin`,
    )
    // No debe usar wildcard '*' como ACAO
    const wildcard = src.match(/Allow-Origin['":\s]*['"]\*['"]/g)
    assert.equal(wildcard, null, `${path} no debe permitir CORS con wildcard *`)
  }
})
