import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import {
  fetchAdminSecurityEvents,
  fetchRecoveryCodesStatus,
  formatSecurityDateAr,
  formatSecurityDateUtc,
  generateAdminRecoveryCodes,
  recordAdminSecurityEvent,
  SECURITY_EVENT_LABELS,
  verifyAdminRecoveryCode,
  type AdminMfaState,
  type AdminSecurityEvent,
} from '@/lib/admin-mfa'
import {
  ShieldCheck,
  ShieldAlert,
  KeyRound,
  Copy,
  Check,
  Trash2,
  RefreshCw,
  LogOut,
  Lock,
  AlertTriangle,
  Smartphone,
} from 'lucide-react'

interface AdminMfaGateProps {
  mfaState: AdminMfaState
  onVerified: () => Promise<void>
  onSignOut: () => Promise<void>
}

export function AdminMfaGate({ mfaState, onVerified, onSignOut }: AdminMfaGateProps) {
  const [selectedFactorId, setSelectedFactorId] = useState<string>(mfaState.verifiedFactors[0]?.id || '')
  const [code, setCode] = useState('')
  const [recoveryMode, setRecoveryMode] = useState(false)
  const [recoveryCode, setRecoveryCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!selectedFactorId && mfaState.verifiedFactors[0]?.id) {
      setSelectedFactorId(mfaState.verifiedFactors[0].id)
    }
  }, [mfaState.verifiedFactors, selectedFactorId])

  const handleVerifyTotp = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanCode = code.replace(/\s+/g, '')
    if (!/^\d{6}$/.test(cleanCode) || !selectedFactorId) {
      setError('Ingresá el código de 6 dígitos de tu aplicación autenticadora.')
      return
    }

    setSubmitting(true)
    setError(null)
    try {
      const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({
        factorId: selectedFactorId,
        code: cleanCode,
      })
      if (verifyError) {
        await recordAdminSecurityEvent('mfa_challenge_failed', 'failure')
        setError('Código TOTP incorrecto o vencido. Verificá la hora de tu dispositivo e intentá de nuevo.')
        return
      }
      await recordAdminSecurityEvent('mfa_verified', 'success')
      await onVerified()
    } finally {
      setSubmitting(false)
    }
  }

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault()
    if (recoveryCode.trim().length < 8) {
      setError('Ingresá uno de tus códigos de recuperación de 8 caracteres.')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      await verifyAdminRecoveryCode(recoveryCode.trim())
      await onVerified()
    } catch (err: any) {
      setError(err?.message || 'No se pudo validar el código de recuperación.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="container py-16 max-w-md mx-auto">
      <div className="rounded-3xl bg-[var(--color-laburante-surface)] border border-[var(--color-laburante-border)] p-6 sm:p-8 shadow-sm space-y-5">
        <div className="flex items-center gap-3">
          <div className="h-12 w-12 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-700 shrink-0">
            <ShieldCheck size={24} />
          </div>
          <div>
            <h1 className="font-heading text-xl font-bold text-[var(--color-laburante-text)]">
              Verificación en dos pasos
            </h1>
            <p className="text-xs text-[var(--color-laburante-text-secondary)]">
              Se requiere nivel AAL2 para acceder al Panel Administrativo.
            </p>
          </div>
        </div>

        {!recoveryMode ? (
          <form onSubmit={handleVerifyTotp} className="space-y-4">
            {mfaState.verifiedFactors.length > 1 && (
              <div>
                <label className="block text-xs font-semibold text-[var(--color-laburante-text)] mb-1">
                  Dispositivo autenticador
                </label>
                <select
                  value={selectedFactorId}
                  onChange={(e) => setSelectedFactorId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[var(--color-laburante-border)] bg-white text-sm"
                >
                  {mfaState.verifiedFactors.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.friendlyName}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[var(--color-laburante-text)] mb-1.5">
                Código de 6 dígitos (Google Authenticator / Authy / 1Password)
              </label>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className="w-full px-4 py-3 rounded-xl border border-[var(--color-laburante-border)] bg-white text-center font-mono text-xl tracking-[0.35em]"
                autoFocus
              />
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || code.length !== 6}
              className="w-full py-2.5 px-4 rounded-xl bg-[var(--color-laburante-indigo)] text-white font-semibold text-sm hover:opacity-95 disabled:opacity-50 transition"
            >
              {submitting ? 'Verificando...' : 'Confirmar e ingresar'}
            </button>

            <div className="flex items-center justify-between pt-2 border-t border-[var(--color-laburante-border)] text-xs">
              <button
                type="button"
                onClick={() => { setRecoveryMode(true); setError(null) }}
                className="text-[var(--color-laburante-indigo)] hover:underline font-medium"
              >
                Usar código de recuperación
              </button>
              <button
                type="button"
                onClick={() => { void onSignOut() }}
                className="text-[var(--color-laburante-text-muted)] hover:text-[var(--color-laburante-text)]"
              >
                Cerrar sesión
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleRecover} className="space-y-4">
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              Al usar un código de recuperación de un solo uso se revocará tu factor TOTP anterior para que puedas vincular un nuevo dispositivo.
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--color-laburante-text)] mb-1.5">
                Código de recuperación (ej. XXXX-XXXX)
              </label>
              <input
                type="text"
                value={recoveryCode}
                onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                placeholder="XXXX-XXXX"
                className="w-full px-4 py-3 rounded-xl border border-[var(--color-laburante-border)] bg-white text-center font-mono text-base tracking-widest"
                autoFocus
              />
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-xl bg-amber-600 text-white font-semibold text-sm hover:bg-amber-700 disabled:opacity-50 transition"
            >
              {submitting ? 'Validando...' : 'Recuperar acceso y desvincular factor'}
            </button>

            <button
              type="button"
              onClick={() => { setRecoveryMode(false); setError(null) }}
              className="w-full text-xs text-[var(--color-laburante-text-secondary)] hover:underline"
            >
              Volver al código TOTP
            </button>
          </form>
        )}
      </div>
    </div>
  )
}

interface AdminSecurityPanelProps {
  mfaState: AdminMfaState
  onRefreshMfaState: () => Promise<void>
}

export function AdminSecurityPanel({ mfaState, onRefreshMfaState }: AdminSecurityPanelProps) {
  const [enrolling, setEnrolling] = useState(false)
  const [enrollData, setEnrollData] = useState<{ factorId: string; qrCode: string; secret: string } | null>(null)
  const [friendlyName, setFriendlyName] = useState('LABURANTE Admin TOTP')
  const [verifyCode, setVerifyCode] = useState('')
  const [copiedSecret, setCopiedSecret] = useState(false)
  const [mfaMsg, setMfaMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const [recoveryRemaining, setRecoveryRemaining] = useState<number | null>(null)
  const [newRecoveryCodes, setNewRecoveryCodes] = useState<string[] | null>(null)
  const [copiedRecovery, setCopiedRecovery] = useState(false)

  const [events, setEvents] = useState<AdminSecurityEvent[]>([])
  const [eventsTotal, setEventsTotal] = useState(0)
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null)
  const [eventsPage, setEventsPage] = useState(1)
  const [eventFilter, setEventFilter] = useState('all')
  const [resultFilter, setResultFilter] = useState<'all' | 'success' | 'failure'>('all')
  const [dateFrom, setDateFrom] = useState('')
  const [loadingEvents, setLoadingEvents] = useState(false)
  const [eventsError, setEventsError] = useState<string | null>(null)

  const loadSecurityData = async () => {
    setLoadingEvents(true)
    setEventsError(null)
    try {
      const [evRes, recCount] = await Promise.all([
        fetchAdminSecurityEvents({
          page: eventsPage,
          pageSize: 15,
          eventType: eventFilter,
          result: resultFilter,
          dateFrom,
        }),
        fetchRecoveryCodesStatus(),
      ])
      setEvents(evRes.events)
      setEventsTotal(evRes.total)
      setCurrentSessionId(evRes.current_session_id)
      setRecoveryRemaining(recCount)
    } catch (err: any) {
      setEventsError(err?.message || 'No se pudo cargar el registro de seguridad (asegurate de aplicar la migración y desplegar admin-security-audit).')
    } finally {
      setLoadingEvents(false)
    }
  }

  useEffect(() => {
    void loadSecurityData()
  }, [eventsPage, eventFilter, resultFilter, dateFrom])

  const handleStartEnroll = async () => {
    setBusy(true)
    setMfaMsg(null)
    try {
      // Limpiar factores no verificados previos para evitar colisiones
      for (const stale of mfaState.unverifiedFactors) {
        await supabase.auth.mfa.unenroll({ factorId: stale.id }).catch(() => {})
      }

      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: friendlyName.trim() || 'LABURANTE Admin TOTP',
      })

      if (error || !data?.totp) {
        setMfaMsg({ type: 'err', text: error?.message || 'No se pudo iniciar la inscripción TOTP.' })
        return
      }

      setEnrollData({
        factorId: data.id,
        qrCode: data.totp.qr_code,
        secret: data.totp.secret,
      })
      setEnrolling(true)
      setVerifyCode('')
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmEnroll = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!enrollData) return
    const clean = verifyCode.replace(/\s+/g, '')
    if (!/^\d{6}$/.test(clean)) {
      setMfaMsg({ type: 'err', text: 'Ingresá el código de 6 dígitos generado por tu app.' })
      return
    }

    setBusy(true)
    setMfaMsg(null)
    try {
      const { error } = await supabase.auth.mfa.challengeAndVerify({
        factorId: enrollData.factorId,
        code: clean,
      })
      if (error) {
        await recordAdminSecurityEvent('mfa_challenge_failed', 'failure')
        setMfaMsg({ type: 'err', text: 'Código inválido. Revisá que el código no haya expirado.' })
        return
      }

      await recordAdminSecurityEvent('mfa_enrolled', 'success')
      setEnrolling(false)
      setEnrollData(null)
      setVerifyCode('')
      await onRefreshMfaState()

      // Generar códigos de recuperación iniciales automáticamente tras activar el primer factor
      try {
        const codes = await generateAdminRecoveryCodes()
        setNewRecoveryCodes(codes)
      } catch {
        // Si la Edge Function aún no está desplegada, no bloqueamos la activación MFA
      }

      setMfaMsg({ type: 'ok', text: 'Autenticación en dos pasos (TOTP) activada. Tu sesión ahora opera en nivel AAL2.' })
      await loadSecurityData()
    } finally {
      setBusy(false)
    }
  }

  const handleUnenroll = async (factorId: string) => {
    if (mfaState.status !== 'verified_aal2') {
      setMfaMsg({ type: 'err', text: 'Solo podés revocar un factor MFA desde una sesión verificada en AAL2.' })
      return
    }
    setBusy(true)
    setMfaMsg(null)
    try {
      const { error } = await supabase.auth.mfa.unenroll({ factorId })
      if (error) {
        setMfaMsg({ type: 'err', text: error.message || 'No se pudo revocar el factor.' })
        return
      }
      await recordAdminSecurityEvent('mfa_unenrolled', 'success')
      await onRefreshMfaState()
      setMfaMsg({ type: 'ok', text: 'Factor MFA revocado correctamente.' })
      await loadSecurityData()
    } finally {
      setBusy(false)
    }
  }

  const handleRevokeOtherSessions = async () => {
    setBusy(true)
    setMfaMsg(null)
    try {
      const { error } = await supabase.auth.signOut({ scope: 'others' })
      if (error) {
        setMfaMsg({ type: 'err', text: 'No se pudieron cerrar las otras sesiones.' })
        return
      }
      await recordAdminSecurityEvent('sessions_revoked_others', 'success')
      setMfaMsg({ type: 'ok', text: 'Todas las demás sesiones activas fueron cerradas.' })
      await loadSecurityData()
    } finally {
      setBusy(false)
    }
  }

  const handleGenerateRecoveryCodes = async () => {
    setBusy(true)
    setMfaMsg(null)
    try {
      const codes = await generateAdminRecoveryCodes()
      setNewRecoveryCodes(codes)
      setMfaMsg({ type: 'ok', text: 'Nuevos códigos de recuperación generados. Guardalos en un lugar seguro.' })
      await loadSecurityData()
    } catch (err: any) {
      setMfaMsg({ type: 'err', text: err?.message || 'Error al generar códigos de recuperación.' })
    } finally {
      setBusy(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil(eventsTotal / 15))

  return (
    <div className="space-y-6">
      {/* Estado MFA */}
      <div className="rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className={`h-11 w-11 rounded-2xl flex items-center justify-center shrink-0 ${
              mfaState.status === 'verified_aal2'
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : 'bg-amber-50 text-amber-700 border border-amber-200'
            }`}>
              {mfaState.status === 'verified_aal2' ? <ShieldCheck size={22} /> : <ShieldAlert size={22} />}
            </div>
            <div>
              <h2 className="font-heading text-lg font-bold text-[var(--color-laburante-text)]">
                Autenticación en dos pasos (MFA TOTP)
              </h2>
              <p className="text-xs text-[var(--color-laburante-text-secondary)] mt-0.5">
                {mfaState.status === 'verified_aal2'
                  ? `Protegido · Sesión verificada (${mfaState.currentLevel?.toUpperCase()}) · ${mfaState.verifiedFactors.length} factor(es) activo(s)`
                  : 'Pendiente de activación · Tu cuenta admin actualmente ingresa solo con contraseña (AAL1).'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {!enrolling && (
              <button
                type="button"
                disabled={busy}
                onClick={handleStartEnroll}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--color-laburante-indigo)] text-white text-xs font-semibold hover:opacity-95 disabled:opacity-50"
              >
                <Smartphone size={14} />
                {mfaState.verifiedFactors.length > 0 ? 'Agregar otro autenticador' : 'Activar MFA con QR'}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={handleRevokeOtherSessions}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[var(--color-laburante-border)] bg-white text-xs font-semibold text-[var(--color-laburante-text)] hover:bg-slate-50 disabled:opacity-50"
            >
              <LogOut size={14} />
              Cerrar otras sesiones
            </button>
          </div>
        </div>

        {mfaMsg && (
          <div className={`p-3 rounded-xl text-xs border ${
            mfaMsg.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}>
            {mfaMsg.text}
          </div>
        )}

        {/* Formulario de inscripción QR */}
        {enrolling && enrollData && (
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row gap-5 items-center sm:items-start">
              <div className="bg-white p-3 rounded-2xl border border-slate-200 shrink-0">
                <img
                  src={enrollData.qrCode}
                  alt="Código QR para configurar autenticador TOTP"
                  className="w-40 h-40 object-contain"
                />
              </div>
              <div className="flex-1 space-y-3 text-xs">
                <p className="font-bold text-sm text-[var(--color-laburante-text)]">
                  1. Escaneá el código QR con Google Authenticator, Authy o 1Password
                </p>
                <div>
                  <span className="text-[var(--color-laburante-text-secondary)]">Nombre del dispositivo:</span>
                  <input
                    type="text"
                    value={friendlyName}
                    onChange={(e) => setFriendlyName(e.target.value)}
                    className="mt-1 w-full px-3 py-1.5 rounded-lg border border-[var(--color-laburante-border)] bg-white text-xs"
                  />
                </div>
                <div className="p-2.5 rounded-xl bg-white border border-[var(--color-laburante-border)] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] text-[var(--color-laburante-text-muted)]">Clave manual (si no podés escanear)</p>
                    <p className="font-mono text-xs truncate select-all">{enrollData.secret}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(enrollData.secret)
                      setCopiedSecret(true)
                      setTimeout(() => setCopiedSecret(false), 2000)
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 shrink-0 inline-flex items-center gap-1"
                  >
                    {copiedSecret ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
                    {copiedSecret ? 'Copiado' : 'Copiar'}
                  </button>
                </div>

                <form onSubmit={handleConfirmEnroll} className="flex flex-col sm:flex-row gap-2 pt-1">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={verifyCode}
                    onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="Código de 6 dígitos"
                    className="px-3 py-2 rounded-xl border border-[var(--color-laburante-border)] bg-white font-mono text-sm tracking-widest w-full sm:w-44"
                  />
                  <button
                    type="submit"
                    disabled={busy || verifyCode.length !== 6}
                    className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-50"
                  >
                    Verificar y activar
                  </button>
                  <button
                    type="button"
                    onClick={() => { setEnrolling(false); setEnrollData(null) }}
                    className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  >
                    Cancelar
                  </button>
                </form>
              </div>
            </div>
          </div>
        )}

        {/* Factores registrados */}
        {mfaState.verifiedFactors.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-[var(--color-laburante-border)]">
            <p className="text-xs font-semibold text-[var(--color-laburante-text)]">Factores TOTP registrados</p>
            <div className="divide-y divide-[var(--color-laburante-border)] rounded-xl border border-[var(--color-laburante-border)] bg-white">
              {mfaState.verifiedFactors.map((factor) => (
                <div key={factor.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5">
                    <KeyRound size={15} className="text-indigo-600 shrink-0" />
                    <div>
                      <p className="font-semibold text-[var(--color-laburante-text)]">{factor.friendlyName}</p>
                      <p className="text-[11px] text-[var(--color-laburante-text-muted)]">
                        ID: {factor.id.slice(0, 8)}… · Estado: verificado
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleUnenroll(factor.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                  >
                    <Trash2 size={13} />
                    Revocar
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Códigos de recuperación */}
      <div className="rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-5 sm:p-6 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-heading text-base font-bold text-[var(--color-laburante-text)] flex items-center gap-2">
              <Lock size={16} className="text-[var(--color-laburante-indigo)]" />
              Códigos de recuperación de emergencia
            </h3>
            <p className="text-xs text-[var(--color-laburante-text-secondary)] mt-0.5">
              Se almacenan únicamente como hashes SHA-256 irreversibles.{' '}
              {recoveryRemaining !== null && (
                <strong>Disponibles sin usar: {recoveryRemaining}</strong>
              )}
            </p>
          </div>
          <button
            type="button"
            disabled={busy || mfaState.verifiedFactors.length === 0}
            onClick={handleGenerateRecoveryCodes}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[var(--color-laburante-border)] bg-white text-xs font-semibold hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw size={14} />
            {recoveryRemaining ? 'Regenerar códigos' : 'Generar códigos'}
          </button>
        </div>

        {newRecoveryCodes && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-3">
            <div className="flex items-start gap-2 text-xs text-amber-900">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
              <p>
                <strong>Copiá estos códigos ahora.</strong> Por seguridad no se vuelven a mostrar nunca más. Cada código sirve una sola vez.
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {newRecoveryCodes.map((c) => (
                <div key={c} className="px-3 py-2 rounded-lg bg-white border border-amber-200 font-mono text-xs text-center font-bold select-all">
                  {c}
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(newRecoveryCodes.join('\n'))
                setCopiedRecovery(true)
                setTimeout(() => setCopiedRecovery(false), 2000)
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-700 text-white text-xs font-semibold hover:bg-amber-800"
            >
              {copiedRecovery ? <Check size={13} /> : <Copy size={13} />}
              {copiedRecovery ? 'Copiados' : 'Copiar todos los códigos'}
            </button>
          </div>
        )}
      </div>

      {/* Registro de accesos y eventos de seguridad */}
      <div className="rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-heading text-base font-bold text-[var(--color-laburante-text)]">
              Registro inmutable de accesos y seguridad
            </h3>
            <p className="text-xs text-[var(--color-laburante-text-secondary)]">
              Historial protegido por RLS y trigger anti-modificación. Hora local argentina y UTC.
            </p>
          </div>
          <button
            type="button"
            onClick={() => { void loadSecurityData() }}
            disabled={loadingEvents}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[var(--color-laburante-border)] bg-white text-xs font-semibold hover:bg-slate-50"
          >
            <RefreshCw size={13} className={loadingEvents ? 'animate-spin' : ''} />
            Actualizar
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <select
            value={eventFilter}
            onChange={(e) => { setEventFilter(e.target.value); setEventsPage(1) }}
            className="px-3 py-2 rounded-xl border border-[var(--color-laburante-border)] bg-white text-xs"
          >
            <option value="all">Todos los eventos</option>
            {Object.entries(SECURITY_EVENT_LABELS).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>

          <select
            value={resultFilter}
            onChange={(e) => { setResultFilter(e.target.value as any); setEventsPage(1) }}
            className="px-3 py-2 rounded-xl border border-[var(--color-laburante-border)] bg-white text-xs"
          >
            <option value="all">Todos los resultados</option>
            <option value="success">Exitosos</option>
            <option value="failure">Fallidos / Bloqueados</option>
          </select>

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => { setDateFrom(e.target.value); setEventsPage(1) }}
            className="px-3 py-2 rounded-xl border border-[var(--color-laburante-border)] bg-white text-xs"
          />
        </div>

        {eventsError ? (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
            {eventsError}
          </div>
        ) : events.length === 0 ? (
          <p className="text-xs text-[var(--color-laburante-text-muted)] py-6 text-center">
            No hay eventos de seguridad registrados con estos filtros.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[var(--color-laburante-border)] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-[var(--color-laburante-border)] text-[var(--color-laburante-text-secondary)]">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Fecha (AR / UTC)</th>
                  <th className="py-2.5 px-3 font-semibold">Evento</th>
                  <th className="py-2.5 px-3 font-semibold">Resultado</th>
                  <th className="py-2.5 px-3 font-semibold">Nivel / Sesión</th>
                  <th className="py-2.5 px-3 font-semibold">IP / Dispositivo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-laburante-border)]">
                {events.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="font-medium text-[var(--color-laburante-text)]">
                        {formatSecurityDateAr(ev.created_at)}
                      </div>
                      <div className="text-[10px] text-[var(--color-laburante-text-muted)] font-mono">
                        {formatSecurityDateUtc(ev.created_at)}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-medium">
                      {SECURITY_EVENT_LABELS[ev.event_type] || ev.event_type}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        ev.result === 'success'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-rose-50 text-rose-700'
                      }`}>
                        {ev.result === 'success' ? 'Exitoso' : 'Fallido'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px]">
                      <span>{(ev.aal_level || 'aal1').toUpperCase()}</span>
                      {ev.session_id && (
                        <span className="block text-[10px] text-[var(--color-laburante-text-muted)]">
                          {ev.session_id.slice(0, 8)}…
                          {currentSessionId && ev.session_id === currentSessionId ? ' (actual)' : ''}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-[11px] max-w-[220px]">
                      <div className="font-mono">{ev.ip_address || '—'}</div>
                      <div className="truncate text-[var(--color-laburante-text-muted)]" title={ev.user_agent || ''}>
                        {ev.user_agent || '—'}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {eventsTotal > 15 && (
          <div className="flex items-center justify-between text-xs pt-2">
            <span className="text-[var(--color-laburante-text-muted)]">
              Página {eventsPage} de {totalPages} ({eventsTotal} eventos)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={eventsPage <= 1}
                onClick={() => setEventsPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-lg border border-[var(--color-laburante-border)] bg-white disabled:opacity-50"
              >
                Anterior
              </button>
              <button
                type="button"
                disabled={eventsPage >= totalPages}
                onClick={() => setEventsPage((p) => p + 1)}
                className="px-3 py-1 rounded-lg border border-[var(--color-laburante-border)] bg-white disabled:opacity-50"
              >
                Siguiente
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
