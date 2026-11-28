import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowRight, QrCode, ShieldCheck, Sparkles, UserCheck, X } from 'lucide-react'
import { useAuthStore } from '@/stores/auth-store'
import { useAccountReadiness } from '@/hooks/useAccountReadiness'
import WhatsAppVerificationModal from '@/components/profile/WhatsAppVerificationModal'

const HIDDEN_ROUTES = ['/crear-perfil', '/mi-tarjeta', '/ingresar', '/registrar', '/admin', '/empresa']

function getDismissKey(userId: string): string {
  return `laburante:readiness-banner-dismissed:v2:${userId}`
}

export default function FeatureAndProfileBanner() {
  const { user } = useAuthStore()
  const location = useLocation()
  const readiness = useAccountReadiness()

  const [dismissed, setDismissed] = useState(false)
  const [waModalOpen, setWaModalOpen] = useState(false)

  useEffect(() => {
    if (!user?.id) {
      setDismissed(false)
      return
    }
    try {
      setDismissed(window.sessionStorage.getItem(getDismissKey(user.id)) === '1')
    } catch {
      setDismissed(false)
    }
  }, [user?.id])

  if (!user || !readiness.applicable || readiness.loading || readiness.error || readiness.isReady) {
    return null
  }
  if (dismissed) return null
  if (HIDDEN_ROUTES.some((prefix) => location.pathname.startsWith(prefix))) return null

  const handleDismiss = () => {
    setDismissed(true)
    try {
      window.sessionStorage.setItem(getDismissKey(user.id), '1')
    } catch {
      // Ignorar errores de almacenamiento
    }
  }

  const percentValue = readiness.percentage ?? 0
  const profilePaused = readiness.hasProfile && readiness.profileStatus !== 'activo'

  // Caso 1: Cuenta creada sin perfil publicado todavía
  if (!readiness.hasProfile || !readiness.profile) {
    return (
      <div className="border-b border-amber-200 bg-amber-50/90 text-amber-950">
        <div className="container py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start sm:items-center gap-2.5">
            <UserCheck size={18} className="text-amber-700 shrink-0 mt-0.5 sm:mt-0" />
            <p className="leading-relaxed">
              <span className="inline-flex items-center px-2 py-0.5 mr-2 rounded-full bg-amber-200/80 text-amber-950 font-bold text-[11px]">
                {percentValue}%
              </span>
              <strong>Prepará tu perfil en LABURANTE:</strong> cargá tus datos, verificá tu WhatsApp y publicá tu tarjeta LABURANTE para que puedan contactarte.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/crear-perfil"
              className="btn-dark inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl font-heading font-bold text-xs whitespace-nowrap"
            >
              <span>Crear mi perfil</span>
              <ArrowRight size={13} />
            </Link>
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Cerrar aviso"
              className="p-1.5 rounded-lg text-amber-700 hover:bg-amber-200/50 transition-colors cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      </div>
    )
  }

  const pendingItems: string[] = []
  if (!readiness.whatsappVerified) {
    pendingItems.push(
      readiness.whatsappStatus === 'in_progress'
        ? 'confirmar tu WhatsApp (en proceso)'
        : 'verificar tu WhatsApp'
    )
  }
  if (!readiness.cardPublished) {
    pendingItems.push(
      readiness.cardStatus === 'in_preparation'
        ? 'publicar tu tarjeta LABURANTE (en preparación)'
        : 'crear y publicar tu tarjeta LABURANTE'
    )
  }

  return (
    <>
      <div className="border-b border-amber-200 bg-gradient-to-r from-amber-50 via-amber-50/80 to-indigo-50/70 text-[var(--color-laburante-text)]">
        <div className="container py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
          <div className="flex items-start sm:items-center gap-2.5">
            <Sparkles size={18} className="text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
            <p className="leading-relaxed">
              <span className="inline-flex items-center px-2 py-0.5 mr-2 rounded-full bg-amber-200/80 text-amber-950 font-bold text-[11px]">
                {percentValue}% · {readiness.completedCount}/2
              </span>
              <strong>Prepará tu perfil para recibir contactos:</strong> te falta {pendingItems.join(' y ')}.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!readiness.whatsappVerified && (
              readiness.whatsappPhone ? (
                <button
                  type="button"
                  onClick={() => setWaModalOpen(true)}
                  className="btn-dark inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl font-heading font-bold text-xs whitespace-nowrap cursor-pointer"
                >
                  <ShieldCheck size={13} />
                  <span>
                    {readiness.whatsappStatus === 'in_progress'
                      ? 'Ver estado de WhatsApp'
                      : 'Verificar WhatsApp'}
                  </span>
                </button>
              ) : (
                <Link
                  to="/crear-perfil"
                  className="btn-dark inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl font-heading font-bold text-xs whitespace-nowrap"
                >
                  <ShieldCheck size={13} />
                  <span>Cargar WhatsApp</span>
                </Link>
              )
            )}

            {!readiness.cardPublished && (
              <Link
                to={profilePaused && readiness.cardStatus === 'in_preparation' ? '/crear-perfil' : '/mi-tarjeta'}
                className={`${
                  readiness.whatsappVerified ? 'btn-dark' : 'border border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-900'
                } inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl font-heading font-bold text-xs whitespace-nowrap transition-colors`}
              >
                <QrCode size={13} />
                <span>
                  {readiness.cardStatus === 'in_preparation'
                    ? 'Continuar y publicar tarjeta'
                    : 'Crear mi tarjeta'}
                </span>
              </Link>
            )}

            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Cerrar aviso"
              className="p-1.5 rounded-lg text-[var(--color-laburante-text-muted)] hover:bg-black/5 transition-colors cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      </div>

      <WhatsAppVerificationModal
        isOpen={waModalOpen}
        onClose={() => {
          setWaModalOpen(false)
          void readiness.refresh()
        }}
        profileId={readiness.profile.id}
        phone={readiness.whatsappPhone || ''}
        profileName={readiness.profile.name}
        profileSlug={readiness.profile.slug}
      />
    </>
  )
}
