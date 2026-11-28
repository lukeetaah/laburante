import { Link } from 'react-router-dom'
import { CheckCircle2, Circle, ArrowRight, Edit3 } from 'lucide-react'
import type { ProfileWithDetails } from '@/stores/profile-store'
import { normalizeProfileIntent } from '@/lib/profile-publication'
import { getProfileCompletion } from '@/lib/profile-completion'
import { useAccountReadiness } from '@/hooks/useAccountReadiness'
import AccountReadinessCard from '@/components/profile/AccountReadinessCard'

interface ProfileCompletionCardProps {
  profile: ProfileWithDetails
  onOpenWhatsAppVerify?: () => void
  className?: string
}

export default function ProfileCompletionCard({
  profile,
  onOpenWhatsAppVerify,
  className = '',
}: ProfileCompletionCardProps) {
  const readiness = useAccountReadiness()
  const intent = normalizeProfileIntent(profile.intent)
  const isSeeker = intent === 'buscar'

  const hasBio = Boolean(profile.bio?.trim())
  const hasSkills = Boolean((profile.skills && profile.skills.length > 0) || (profile.services && profile.services.length > 0))
  const hasLocation = Boolean(profile.provincia?.trim() && profile.localidad?.trim())
  const hasContact = Boolean(
    profile.contact_methods &&
    profile.contact_methods.some((c) => Boolean(c && c.value && String(c.value).trim().length > 0))
  )

  const profileDataSteps = [
    { label: 'Cuenta creada', done: true },
    { label: 'Agregá una descripción sobre vos', done: hasBio },
    ...(!isSeeker ? [{ label: 'Contá qué sabés hacer (oficios y servicios)', done: hasSkills }] : []),
    { label: 'Completá tu zona y modalidad de trabajo', done: hasLocation },
    { label: 'Sumá al menos un medio de contacto', done: hasContact },
  ]

  const isProfileDataComplete = profileDataSteps.every((s) => s.done)
  const profileDataPercent = getProfileCompletion({
    ...profile,
    skills: profile.skills || [],
    services: profile.services || [],
    contact_methods: profile.contact_methods || [],
    intent: profile.intent,
  })

  const showProfileDataSection = !isProfileDataComplete || profileDataPercent < 100

  return (
    <div className={`space-y-4 ${className}`}>
      {/* A. Puesta a punto de la cuenta (WhatsApp verificado + Tarjeta publicada = 100%) */}
      <AccountReadinessCard onOpenWhatsAppVerify={onOpenWhatsAppVerify} />

      {/* B. Completitud de los datos del perfil (independiente de la puesta a punto) */}
      {showProfileDataSection ? (
        <div className="rounded-3xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--color-laburante-surface-alt)] border border-[var(--color-laburante-border)] text-[var(--color-laburante-text-secondary)] text-[11px] font-bold">
                Completitud de datos del perfil · {profileDataPercent}%
              </div>
              <h4 className="font-heading text-sm sm:text-base font-extrabold text-[var(--color-laburante-text)]">
                {readiness.isReady
                  ? 'Podés sumar más datos para destacar mejor en las búsquedas.'
                  : isSeeker
                  ? 'Tu perfil todavía puede contar un poco más sobre vos.'
                  : 'Completá la información de tu perfil para aparecer mejor en las búsquedas.'}
              </h4>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {profileDataSteps.map((step, idx) => (
              <div
                key={idx}
                className={`flex items-center gap-2.5 p-2.5 rounded-xl border text-xs transition-colors ${
                  step.done
                    ? 'border-emerald-200 bg-emerald-50/50 text-emerald-950 font-medium'
                    : 'border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)]/50 text-[var(--color-laburante-text-secondary)]'
                }`}
              >
                {step.done ? (
                  <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                ) : (
                  <Circle size={16} className="text-slate-400 shrink-0" />
                )}
                <span className="truncate">{step.label}</span>
              </div>
            ))}
          </div>

          <div className="pt-2 border-t border-[var(--color-laburante-border)]/60">
            <Link
              to="/crear-perfil"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-[var(--color-laburante-border)] bg-white hover:bg-[var(--color-laburante-surface-alt)] font-heading font-bold text-xs text-[var(--color-laburante-text)] transition-colors"
            >
              <span>Completar datos del perfil</span>
              <ArrowRight size={13} />
            </Link>
          </div>
        </div>
      ) : (
        <div className="flex justify-end">
          <Link
            to="/crear-perfil"
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[var(--color-laburante-border)] font-heading font-bold text-xs text-[var(--color-laburante-text)] hover:bg-[var(--color-laburante-surface-alt)] transition-colors shadow-2xs"
          >
            <Edit3 size={13} />
            <span>Editar datos del perfil</span>
          </Link>
        </div>
      )}
    </div>
  )
}
