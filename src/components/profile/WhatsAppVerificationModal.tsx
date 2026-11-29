import { useState, useEffect, useRef } from 'react'
import {
  X,
  CheckCircle2,
  ShieldCheck,
  MessageCircle,
  ExternalLink,
  Smartphone,
  RefreshCw,
  Send,
  AlertCircle,
  Copy,
  Info,
} from 'lucide-react'
import { useProfileStore } from '@/stores/profile-store'
import { useAuthStore } from '@/stores/auth-store'
import { useNotificationStore } from '@/stores/notification-store'
import { useOperationalSettings } from '@/lib/operational-settings'
import { generateWhatsAppVerificationMessage } from '@/lib/whatsapp-reference'
import { notifyAccountReadinessChanged } from '@/lib/account-readiness'

interface WhatsAppVerificationModalProps {
  isOpen: boolean
  onClose: () => void
  profileId: string
  phone: string
  profileName: string
  profileSlug?: string
}

export default function WhatsAppVerificationModal({
  isOpen,
  onClose,
  profileId,
  phone,
  profileName,
  profileSlug,
}: WhatsAppVerificationModalProps) {
  const { adminApproveWhatsAppVerification } = useProfileStore()
  const { isAdmin } = useAuthStore()
  const { addNotification } = useNotificationStore()
  const { officialWhatsApp, officialWhatsAppFormatted } = useOperationalSettings()

  const [verificationCode, setVerificationCode] = useState('')
  const [requestId, setRequestId] = useState('')
  const [step, setStep] = useState<'send' | 'waiting' | 'success'>('send')
  const [loading, setLoading] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [isAlreadyPending, setIsAlreadyPending] = useState(false)
  const [initLoading, setInitLoading] = useState(false)
  const initializedSessionRef = useRef<string | null>(null)

  const handleRetry = () => {
    if (!phone.trim()) return
    setError(null)
    setInitLoading(true)
    const slug = profileSlug || profileName.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    useProfileStore.getState().requestWhatsAppVerification(profileId, profileName, slug, phone).then((res) => {
      setInitLoading(false)
      if (res.error) setError(res.error)
      if (res.code) {
        setVerificationCode(res.code)
      }
      if (res.requestId) setRequestId(res.requestId)
      if (res.alreadyPending) setIsAlreadyPending(true)
    }).catch(() => {
      setInitLoading(false)
      setError('No pudimos generar la referencia de verificación. Podés reintentar.')
    })
  }

  // Inicializar o cargar solicitud una sola vez por apertura y teléfono
  useEffect(() => {
    if (!isOpen) {
      initializedSessionRef.current = null
      return
    }

    const cleanTargetPhone = phone.replace(/[^0-9]/g, '')
    if (!cleanTargetPhone || !profileId) {
      initializedSessionRef.current = null
      setVerificationCode('')
      setRequestId('')
      setInitLoading(false)
      setError(null)
      setStep('send')
      setIsAlreadyPending(false)
      return
    }

    const sessionKey = `${profileId}:${cleanTargetPhone}`
    if (initializedSessionRef.current === sessionKey) {
      return
    }
    initializedSessionRef.current = sessionKey

    setError(null)
    setStep('send')
    setIsAlreadyPending(false)
    setInitLoading(true)
    let cancelled = false
    const timeoutId = setTimeout(() => {
      if (!cancelled) {
        setInitLoading(false)
        setError('La solicitud demoró más de lo esperado. Podés reintentar.')
      }
    }, 10000)

    const slug = profileSlug || profileName.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    useProfileStore.getState().requestWhatsAppVerification(profileId, profileName, slug, phone).then((res) => {
      if (cancelled) return
      clearTimeout(timeoutId)
      setInitLoading(false)
      if (res.error) setError(res.error)
      if (res.code) {
        setVerificationCode(res.code)
      }
      if (res.requestId) setRequestId(res.requestId)
      if (res.alreadyPending) setIsAlreadyPending(true)
    }).catch(() => {
      if (cancelled) return
      clearTimeout(timeoutId)
      setInitLoading(false)
      setError('No pudimos preparar la verificación de WhatsApp. Podés reintentar.')
    })

    return () => {
      cancelled = true
      clearTimeout(timeoutId)
    }
  }, [isOpen, profileId, phone])

  // Sondeo no invasivo en segundo plano cuando está en espera
  useEffect(() => {
    if (!isOpen || step !== 'waiting') return

    const interval = setInterval(async () => {
      const { fetchPendingWhatsAppVerifications, fetchMyProfile, myProfile } = useProfileStore.getState()
      if (myProfile?.whatsapp_verified) {
        setStep('success')
        return
      }

      const all = await fetchPendingWhatsAppVerifications()
      const req = all.find((r) => r.id === requestId || r.profile_id === profileId)
      if (req?.status === 'aprobado') {
        await fetchMyProfile()
        notifyAccountReadinessChanged()
        setStep('success')
      }
    }, 4000)

    return () => clearInterval(interval)
  }, [isOpen, step, requestId, profileId])

  if (!isOpen) return null

  const cleanPhone = phone.replace(/[^0-9]/g, '')
  const hasPhone = cleanPhone.length > 0
  const verificationText = generateWhatsAppVerificationMessage(profileName, verificationCode)

  const handleOpenWhatsApp = () => {
    const url = `https://wa.me/${officialWhatsApp}?text=${encodeURIComponent(verificationText)}`
    window.open(url, '_blank')
    setStep('waiting')
  }

  const handleCopyReference = () => {
    if (!verificationCode) return
    navigator.clipboard.writeText(verificationCode)
    setCopied(true)
    setTimeout(() => setCopied(false), 2500)
  }

  const handleCheckStatus = async () => {
    setChecking(true)
    setError(null)
    const { fetchPendingWhatsAppVerifications, fetchMyProfile, myProfile } = useProfileStore.getState()

    if (myProfile?.whatsapp_verified) {
      setChecking(false)
      setStep('success')
      return
    }

    const all = await fetchPendingWhatsAppVerifications()
    const req = all.find((r) => r.id === requestId || r.profile_id === profileId)

    setChecking(false)
    if (req?.status === 'aprobado') {
      await fetchMyProfile()
      notifyAccountReadinessChanged()
      setStep('success')
    } else {
      setError('Aún estamos aguardando la recepción del mensaje en nuestra línea oficial. Si ya lo enviaste, la aprobación manual puede tomar unos momentos.')
    }
  }

  const handleAdminDirectApprove = async () => {
    setLoading(true)
    setError(null)
    const res = await adminApproveWhatsAppVerification(requestId, verificationCode)
    setLoading(false)
    if (res.error) {
      setError(res.error)
    } else {
      setStep('success')
      void addNotification({ kind: 'profile_whatsapp_verified', profileId })
      setTimeout(() => {
        onClose()
      }, 1800)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="relative w-full max-w-lg rounded-3xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-6 sm:p-8 shadow-2xl space-y-6">
        {/* Botón cerrar */}
        <button
          onClick={onClose}
          className="absolute top-5 right-5 p-2 rounded-xl text-[var(--color-laburante-text-muted)] hover:text-[var(--color-laburante-text)] hover:bg-[var(--color-laburante-surface-alt)] transition-colors cursor-pointer"
          aria-label="Cerrar"
        >
          <X size={20} />
        </button>

        {/* Encabezado */}
        <div className="flex items-start gap-4">
          <div className="h-12 w-12 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center shrink-0">
            <ShieldCheck size={26} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-heading text-xl font-bold text-[var(--color-laburante-text)]">
                Verificá tu WhatsApp
              </h2>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                Opcional
              </span>
            </div>
            <p className="text-xs text-[var(--color-laburante-text-secondary)] mt-1 leading-relaxed">
              Podés crear tu cuenta y completar tu perfil sin verificar WhatsApp. Esta verificación confirma que el número te pertenece y suma el sello oficial de confianza.
            </p>
          </div>
        </div>

        {error && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
            <AlertCircle size={16} className="shrink-0 mt-0.5 text-rose-600" />
            <span className="leading-relaxed">{error}</span>
          </div>
        )}

        {isAlreadyPending && step === 'send' && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
            <AlertCircle size={16} className="shrink-0 mt-0.5 text-amber-700" />
            <div className="space-y-0.5">
              <p className="font-bold text-amber-950">Solicitud en curso</p>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                Ya tenías una referencia asignada a tu perfil. La conservamos para que puedas abrir WhatsApp y enviar el mensaje cuando desees.
              </p>
            </div>
          </div>
        )}

        {step === 'success' ? (
          <div className="py-6 text-center space-y-3">
            <div className="h-16 w-16 rounded-full bg-emerald-100 text-emerald-600 mx-auto flex items-center justify-center animate-bounce">
              <CheckCircle2 size={36} />
            </div>
            <h3 className="font-heading text-xl font-bold text-emerald-950">
              ¡WhatsApp verificado con éxito!
            </h3>
            <p className="text-xs text-emerald-800 max-w-sm mx-auto leading-relaxed">
              Tu número <strong className="font-semibold">{phone}</strong> fue certificado. Tu perfil ya luce el sello oficial de confianza.
            </p>
            <div className="pt-3">
              <button
                type="button"
                onClick={onClose}
                className="btn-dark py-2.5 px-6 rounded-xl text-xs font-semibold cursor-pointer"
              >
                Continuar
              </button>
            </div>
          </div>
        ) : step === 'waiting' ? (
          /* PASO 2: En espera de recepción */
          <div className="space-y-5">
            <div className="p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200 text-xs text-emerald-950 space-y-2">
              <p className="font-bold text-emerald-900 flex items-center gap-1.5">
                <MessageCircle size={16} className="text-emerald-700" />
                Mensaje preparado para la Línea Oficial
              </p>
              <p className="text-[11px] leading-relaxed text-emerald-800">
                Se abrió WhatsApp con tu mensaje y referencia asignada hacia nuestra línea oficial{' '}
                <strong className="text-emerald-950">{officialWhatsAppFormatted}</strong>.
              </p>
              <p className="text-[11px] leading-relaxed text-emerald-800">
                Al enviarlo desde tu dispositivo, nuestro equipo comprueba que el remitente coincida con tu número declarado ({phone}) y aprueba la certificación.
              </p>
            </div>

            {/* Referencia asignada */}
            <div className="p-4 rounded-2xl bg-[var(--color-laburante-surface-alt)] border border-[var(--color-laburante-border)] space-y-2">
              <span className="text-[11px] font-medium text-[var(--color-laburante-text-muted)] block">
                Tu referencia de gestión:
              </span>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-lg font-bold tracking-wider text-[var(--color-laburante-text)]">
                  {verificationCode}
                </span>
                <button
                  type="button"
                  onClick={handleCopyReference}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[var(--color-laburante-border)] bg-white hover:bg-slate-50 text-xs font-medium text-[var(--color-laburante-text-secondary)] transition-colors cursor-pointer"
                >
                  <Copy size={13} />
                  <span>{copied ? '¡Copiada!' : 'Copiar'}</span>
                </button>
              </div>
            </div>

            {/* Exclusivo para administradores en sesión */}
            {isAdmin && (
              <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="font-bold flex items-center gap-1 text-indigo-900">
                    <ShieldCheck size={15} className="text-indigo-600" />
                    Sesión de Administrador activa
                  </p>
                  <p className="text-[11px] text-indigo-800">
                    Podés certificar esta solicitud directamente:
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAdminDirectApprove}
                  disabled={loading}
                  className="btn-dark py-2 px-4 rounded-xl text-xs font-bold shrink-0 cursor-pointer shadow-xs"
                >
                  {loading ? <RefreshCw size={13} className="animate-spin" /> : 'Aprobar como Admin ✓'}
                </button>
              </div>
            )}

            {/* Botones de acción */}
            <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
              <button
                type="button"
                onClick={handleOpenWhatsApp}
                className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer"
              >
                <MessageCircle size={15} />
                <span>Reabrir WhatsApp</span>
                <ExternalLink size={13} />
              </button>

              <button
                type="button"
                onClick={handleCheckStatus}
                disabled={checking}
                className="flex-1 py-2.5 px-3 rounded-xl border border-[var(--color-laburante-border)] hover:bg-[var(--color-laburante-surface-alt)] text-[var(--color-laburante-text-secondary)] text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer"
              >
                <RefreshCw size={14} className={checking ? 'animate-spin' : ''} />
                <span>Comprobar estado</span>
              </button>
            </div>

            <div className="pt-2 text-center border-t border-[var(--color-laburante-border)]/60">
              <button
                type="button"
                onClick={onClose}
                className="text-xs text-[var(--color-laburante-text-muted)] hover:text-[var(--color-laburante-text)] font-medium hover:underline cursor-pointer"
              >
                Continuar navegando y revisar más tarde
              </button>
            </div>
          </div>
        ) : (
          /* PASO 1: Envío inicial transparente */
          <div className="space-y-5">
            {/* Información de transparencia */}
            <div className="p-4 rounded-2xl bg-[var(--color-laburante-surface-alt)] border border-[var(--color-laburante-border)] text-xs text-[var(--color-laburante-text-secondary)] space-y-2">
              <div className="flex items-center gap-2 font-semibold text-[var(--color-laburante-text)]">
                <Smartphone size={16} className="text-emerald-600 shrink-0" />
                <span>Cómo funciona la verificación</span>
              </div>
              <ul className="text-[11px] leading-relaxed space-y-1 text-[var(--color-laburante-text-secondary)] list-disc list-inside">
                <li>Al presionar el botón, se abrirá WhatsApp con un mensaje preconfigurado.</li>
                <li>El mensaje se envía a nuestra línea oficial: <strong className="text-[var(--color-laburante-text)]">{officialWhatsAppFormatted}</strong>.</li>
                <li>El mensaje no se envía solo: vas a poder revisar el destinatario y decidir si querés enviarlo.</li>
                <li>La revisión es manual: no te solicitamos contraseñas, PIN ni códigos de acceso.</li>
              </ul>
            </div>

            {/* Referencia asignada y número a verificar */}
            <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 text-center space-y-2.5">
              {hasPhone && (
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white border border-emerald-200 text-xs font-semibold text-emerald-950">
                  <Smartphone size={13} className="text-emerald-600" />
                  <span>Tu número: {phone}</span>
                </div>
              )}
              <p className="text-xs font-semibold text-emerald-900 uppercase tracking-wider">
                Referencia de solicitud
              </p>
              <div className="flex items-center justify-center gap-2">
                {initLoading ? (
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-900 px-4 py-2 rounded-xl bg-white border border-emerald-200 shadow-2xs">
                    <RefreshCw size={15} className="animate-spin text-emerald-600" />
                    <span>Generando referencia única...</span>
                  </span>
                ) : (
                  <span className="font-mono text-2xl sm:text-3xl font-extrabold tracking-widest text-emerald-950 px-4 py-1.5 rounded-xl bg-white border border-emerald-300 shadow-2xs">
                    {verificationCode || (hasPhone ? (error ? 'No disponible' : 'Pendiente') : 'Sin teléfono')}
                  </span>
                )}
                {verificationCode && !initLoading ? (
                  <button
                    type="button"
                    onClick={handleCopyReference}
                    className="p-2.5 rounded-xl border border-emerald-300 bg-white hover:bg-emerald-100 text-xs font-semibold text-emerald-900 transition-colors cursor-pointer"
                    title="Copiar referencia"
                  >
                    {copied ? <CheckCircle2 size={16} className="text-emerald-600" /> : <Copy size={16} />}
                  </button>
                ) : null}
              </div>
              <p className="text-[11px] text-emerald-800">
                Identifica tu pedido sin revelar datos privados.
              </p>
              {!verificationCode && !initLoading && hasPhone && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={handleRetry}
                    className="text-xs text-emerald-800 hover:text-emerald-950 font-semibold underline cursor-pointer"
                  >
                    Reintentar preparar solicitud
                  </button>
                </div>
              )}
            </div>

            {/* Destino y acción */}
            <div className="space-y-3">
              {!hasPhone && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle size={15} className="shrink-0 mt-0.5 text-amber-600" />
                    <span>Cargá tu número de WhatsApp en los medios de contacto de tu perfil para poder certificarlo.</span>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={handleOpenWhatsApp}
                disabled={!verificationCode || initLoading || !hasPhone}
                className="w-full py-3.5 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-heading font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer disabled:opacity-50"
              >
                <Send size={16} />
                <span>Abrir WhatsApp para verificar</span>
                <ExternalLink size={14} />
              </button>

              <button
                type="button"
                onClick={onClose}
                className="w-full py-2.5 px-4 rounded-xl border border-[var(--color-laburante-border)] hover:bg-[var(--color-laburante-surface-alt)] text-xs font-semibold text-[var(--color-laburante-text-secondary)] transition-colors cursor-pointer"
              >
                Continuar sin verificar
              </button>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-[11px] text-slate-600 flex items-start gap-2">
              <Info size={14} className="shrink-0 mt-0.5 text-slate-500" />
              <span>
                Podés verificar tu número en cualquier momento posterior desde la edición de tu perfil. Tu cuenta y publicaciones funcionan plenamente.
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
