import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { useAccountReadiness } from '@/hooks/useAccountReadiness'
import WhatsAppVerificationModal from '@/components/profile/WhatsAppVerificationModal'

interface AccountReadinessCardProps {
  onOpenWhatsAppVerify?: () => void
  hideWhenReady?: boolean
  compact?: boolean
  className?: string
}

export default function AccountReadinessCard({
  onOpenWhatsAppVerify,
  hideWhenReady = false,
  compact = false,
  className = '',
}: AccountReadinessCardProps) {
  const readiness = useAccountReadiness()
  const [internalWaModalOpen, setInternalWaModalOpen] = useState(false)

  const internalModalNode = !onOpenWhatsAppVerify && readiness.profile && internalWaModalOpen ? (
    <WhatsAppVerificationModal
      isOpen={internalWaModalOpen}
      onClose={() => {
        setInternalWaModalOpen(false)
        void readiness.refresh()
      }}
      profileId={readiness.profile.id}
      phone={readiness.whatsappPhone || ''}
      profileName={readiness.profile.name}
      profileSlug={readiness.profile.slug}
    />
  ) : null

  if (!readiness.applicable) return internalModalNode

  if (readiness.loading) {
    if (hideWhenReady) return internalModalNode
    return (
      <>
        <div
          className={`rounded-3xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-5 sm:p-6 shadow-xs ${className}`}
          aria-busy="true"
        >
          <div className="flex items-center gap-3 text-xs text-[var(--color-laburante-text-secondary)]">
            <Loader2 size={18} className="animate-spin text-[var(--color-laburante-indigo)] shrink-0" />
            <span>Verificando el estado real de tu cuenta y tu tarjeta...</span>
          </div>
        </div>
        {internalModalNode}
      </>
    )
  }

  if (readiness.error) {
    return (
      <>
        <div
          className={`rounded-3xl border border-amber-200 bg-amber-50/80 p-5 text-xs text-amber-950 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${className}`}
          role="alert"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle size={18} className="text-amber-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-heading font-bold text-sm text-amber-950">
                No pudimos confirmar el estado completo de tu puesta a punto
              </p>
              <p className="text-amber-900 mt-0.5">
                Hubo un problema de conexión al consultar tu tarjeta. Reintentá para ver tu progreso actualizado.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void readiness.refresh()}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-amber-300 font-heading font-bold text-xs text-amber-950 hover:bg-amber-100 transition-colors shrink-0 cursor-pointer"
          >
            <RefreshCw size={13} />
            <span>Reintentar</span>
          </button>
        </div>
        {internalModalNode}
      </>
    )
  }

  if (readiness.isReady) {
    if (hideWhenReady) return internalModalNode
    return (
      <>
        <div
          className={`rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 sm:p-5 text-xs text-emerald-950 ${className}`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-700 shrink-0">
                <CheckCircle2 size={20} />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="font-heading font-bold text-sm text-emerald-950">Puesta a punto completada</p>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                    100%
                  </span>
                </div>
                <p className="text-emerald-800 text-[11px] mt-0.5">
                  Tu WhatsApp está verificado y tu tarjeta LABURANTE ya está publicada para compartir.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {readiness.cardUrlPath && (
                <Link
                  to={readiness.cardUrlPath}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-emerald-300 font-heading font-bold text-xs text-emerald-900 hover:bg-emerald-100/60 transition-colors shadow-2xs"
                >
                  <ExternalLink size={13} />
                  <span>Ver mi tarjeta</span>
                </Link>
              )}
              <Link
                to="/mi-tarjeta"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 text-white font-heading font-bold text-xs hover:bg-emerald-800 transition-colors shadow-2xs"
              >
                <QrCode size={13} />
                <span>Gestionar tarjeta</span>
              </Link>
            </div>
          </div>
        </div>
        {internalModalNode}
      </>
    )
  }

  const handleOpenWhatsApp = () => {
    if (onOpenWhatsAppVerify) {
      onOpenWhatsAppVerify()
    } else {
      setInternalWaModalOpen(true)
    }
  }

  const percentValue = readiness.percentage ?? 0
  const profilePaused = readiness.hasProfile && readiness.profileStatus !== 'activo'

  return (
    <section
      aria-label="Puesta a punto de tu cuenta"
      className={`rounded-3xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] ${
        compact ? 'p-4 sm:p-5 space-y-3.5' : 'p-5 sm:p-6 space-y-4'
      } shadow-xs ${className}`}
    >
      {/* Header + Progress */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold">
            Puesta a punto · {readiness.completedCount} de {readiness.totalSteps} pasos
          </div>
          <h3 className="font-heading text-base sm:text-lg font-extrabold text-[var(--color-laburante-text)]">
            Prepará tu perfil para que puedan encontrarte y contactarte.
          </h3>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div className="text-right">
            <span className="font-heading text-lg font-extrabold text-[var(--color-laburante-text)]">
              {percentValue}%
            </span>
            <p className="text-[10px] text-[var(--color-laburante-text-muted)]">completado</p>
          </div>
        </div>
      </div>

      {/* Progress Bar */}
      <div
        className="h-2 w-full rounded-full bg-[var(--color-laburante-surface-alt)] overflow-hidden"
        role="progressbar"
        aria-valuenow={percentValue}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Progreso de puesta a punto de tu cuenta"
      >
        <div
          className="h-full rounded-full bg-emerald-600 transition-all duration-300"
          style={{ width: `${percentValue}%` }}
        />
      </div>

      {/* 2 Mandatory Steps */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* PASO 1: WhatsApp */}
        <div
          className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 ${
            readiness.whatsappStatus === 'verified'
              ? 'border-emerald-200 bg-emerald-50/50'
              : readiness.whatsappStatus === 'in_progress'
              ? 'border-amber-200 bg-amber-50/40'
              : 'border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)]/50'
          }`}
        >
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-laburante-text-muted)]">
                Paso 1
              </span>
              {readiness.whatsappStatus === 'verified' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                  <CheckCircle2 size={12} /> Verificado
                </span>
              ) : readiness.whatsappStatus === 'in_progress' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-bold">
                  <Clock size={12} /> En proceso
                </span>
              ) : (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-700 text-[11px] font-bold">
                  Pendiente
                </span>
              )}
            </div>

            <h4 className="font-heading font-bold text-sm text-[var(--color-laburante-text)]">
              Verificá tu WhatsApp
            </h4>
            <p className="text-xs text-[var(--color-laburante-text-secondary)] leading-relaxed">
              {readiness.whatsappStatus === 'in_progress'
                ? 'Tu solicitud está abierta. Enviá el código desde tu WhatsApp o consultá si ya fue aprobada.'
                : 'Confirmá tu número para que las personas puedan contactarte de manera más directa y confiable.'}
            </p>
          </div>

          <div>
            {readiness.whatsappStatus === 'verified' ? (
              <p className="text-[11px] font-semibold text-emerald-800 flex items-center gap-1.5">
                <ShieldCheck size={14} className="text-emerald-600" />
                Número verificado correctamente
              </p>
            ) : !readiness.hasProfile ? (
              <Link
                to="/crear-perfil"
                className="btn-dark inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl font-heading font-bold text-xs"
              >
                <span>Crear perfil y cargar WhatsApp</span>
                <ArrowRight size={13} />
              </Link>
            ) : !readiness.whatsappPhone ? (
              <Link
                to="/crear-perfil"
                className="btn-dark inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl font-heading font-bold text-xs"
              >
                <span>Cargar mi WhatsApp</span>
                <ArrowRight size={13} />
              </Link>
            ) : (
              <button
                type="button"
                onClick={handleOpenWhatsApp}
                className="btn-dark inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl font-heading font-bold text-xs cursor-pointer"
              >
                <ShieldCheck size={14} />
                <span>
                  {readiness.whatsappStatus === 'in_progress'
                    ? 'Continuar verificación'
                    : 'Verificar WhatsApp'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* PASO 2: Tarjeta LABURANTE */}
        <div
          className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 ${
            readiness.cardStatus === 'published'
              ? 'border-emerald-200 bg-emerald-50/50'
              : readiness.cardStatus === 'in_preparation'
              ? 'border-amber-200 bg-amber-50/40'
              : 'border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)]/50'
          }`}
        >
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-laburante-text-muted)]">
                Paso 2
              </span>
              {readiness.cardStatus === 'published' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                  <CheckCircle2 size={12} /> Publicada
                </span>
              ) : readiness.cardStatus === 'in_preparation' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-bold">
                  <Clock size={12} /> En preparación
                </span>
              ) : (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-700 text-[11px] font-bold">
                  Pendiente
                </span>
              )}
            </div>

            <h4 className="font-heading font-bold text-sm text-[var(--color-laburante-text)]">
              Creá y publicá tu tarjeta LABURANTE
            </h4>
            <p className="text-xs text-[var(--color-laburante-text-secondary)] leading-relaxed">
              {readiness.cardStatus === 'in_preparation'
                ? profilePaused
                  ? 'Tenés tu tarjeta guardada, pero tu perfil está pausado. Activalo para que quede publicada.'
                  : 'Ya guardaste tu tarjeta, pero todavía no está publicada. Activala para que puedan verla.'
                : 'Creá tu tarjeta digital con tu información y compartila mediante tu enlace o código QR.'}
            </p>
          </div>

          <div>
            {readiness.cardStatus === 'published' ? (
              <div className="flex flex-wrap items-center gap-2">
                {readiness.cardUrlPath && (
                  <Link
                    to={readiness.cardUrlPath}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-emerald-300 font-heading font-bold text-xs text-emerald-900 hover:bg-emerald-100/60 transition-colors"
                  >
                    <ExternalLink size={13} />
                    <span>Ver mi tarjeta</span>
                  </Link>
                )}
              </div>
            ) : !readiness.hasProfile ? (
              <Link
                to="/crear-perfil"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-[var(--color-laburante-border)] bg-white hover:bg-[var(--color-laburante-surface-alt)] font-heading font-bold text-xs text-[var(--color-laburante-text)] transition-colors"
              >
                <span>Crear perfil primero</span>
                <ArrowRight size={13} />
              </Link>
            ) : profilePaused && readiness.cardStatus === 'in_preparation' ? (
              <Link
                to="/crear-perfil"
                className="btn-dark inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl font-heading font-bold text-xs"
              >
                <span>Activar perfil y publicar</span>
                <ArrowRight size={13} />
              </Link>
            ) : (
              <Link
                to="/mi-tarjeta"
                className="btn-dark inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl font-heading font-bold text-xs"
              >
                <QrCode size={14} />
                <span>
                  {readiness.cardStatus === 'in_preparation'
                    ? 'Continuar y publicar'
                    : 'Crear mi tarjeta'}
                </span>
              </Link>
            )}
          </div>
        </div>
      </div>

      {internalModalNode}
    </section>
  )
}
