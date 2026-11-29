import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { MapPin, Briefcase } from 'lucide-react'
import type { ProfileWithDetails } from '@/stores/profile-store'
import { formatModality } from '@/lib/profile-format'
import { formatProfileLocation } from '@/lib/profile-location'
import { formatRating } from '@/lib/rating-format'
import { getCanonicalCardUrl, shouldShowProfileCardQr } from '@/lib/digital-card'
import { generateQrSvgString } from '@/lib/qr-service'
import ReviewStars from './ReviewStars'

interface ProfileCardProps {
  profile: ProfileWithDetails
}

export default function ProfileCard({ profile }: ProfileCardProps) {
  const showQr = shouldShowProfileCardQr(profile)
  const cardKey = profile.public_card_key?.trim() || ''
  const [qrSvg, setQrSvg] = useState<string>('')

  useEffect(() => {
    let active = true
    if (!showQr || !cardKey) {
      setQrSvg('')
      return
    }

    const cardUrl = getCanonicalCardUrl(cardKey)
    generateQrSvgString(cardUrl, { margin: 2, width: 128 })
      .then((svg) => {
        if (active) setQrSvg(svg)
      })
      .catch(() => {
        if (active) setQrSvg('')
      })

    return () => {
      active = false
    }
  }, [showQr, cardKey])

  return (
    <article className="group relative rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-6 transition-all duration-200 hover:border-[var(--color-laburante-border-hover)] hover:shadow-md hover:-translate-y-0.5 flex flex-col justify-between">
      {showQr && qrSvg && (
        <Link
          to={`/t/${encodeURIComponent(cardKey)}`}
          aria-label={`Tarjeta digital de ${profile.name}`}
          title={`Tarjeta digital de ${profile.name}`}
          className="absolute top-4 right-4 z-10 flex h-[60px] w-[60px] items-center justify-center rounded-lg border border-slate-200 bg-white p-1 shadow-2xs transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-laburante-indigo)]"
        >
          <span
            className="block h-full w-full [&>svg]:h-full [&>svg]:w-full"
            dangerouslySetInnerHTML={{ __html: qrSvg }}
            aria-hidden="true"
          />
          <span className="sr-only">Tarjeta digital de {profile.name}</span>
        </Link>
      )}
      <div>
        {/* Header: Name + Location */}
        <div className="flex items-start gap-4 mb-3">
          <div className="h-12 w-12 overflow-hidden rounded-full bg-[var(--color-laburante-surface-alt)] border border-[var(--color-laburante-border)] flex items-center justify-center font-heading font-bold text-lg text-[var(--color-laburante-text)] flex-shrink-0">
            {profile.photo_url ? <img src={profile.photo_url} alt={`Foto de ${profile.name}`} className="h-full w-full object-cover" /> : profile.name.charAt(0)}
          </div>
          <div className="min-w-0 flex-1 pr-14">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h3 className="font-heading text-lg font-bold text-[var(--color-laburante-text)] truncate group-hover:text-[var(--color-laburante-indigo)] transition-colors">
                {profile.name}
              </h3>
              {profile.whatsapp_verified && (
                <span
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200"
                  title="Número de WhatsApp verificado por LABURANTE"
                >
                  ✓ Número verificado
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-xs text-[var(--color-laburante-text-secondary)] mt-0.5">
              <MapPin size={13} className="text-[var(--color-laburante-accent)] flex-shrink-0" />
              <span className="truncate">{formatProfileLocation(profile)}</span>
            </div>
          </div>
        </div>

        {/* Bio summary */}
        {profile.bio && (
          <p className="text-sm text-[var(--color-laburante-text-secondary)] line-clamp-2 leading-relaxed mb-4">
            {profile.bio}
          </p>
        )}

        {/* Skills / Categories Badges */}
        {profile.skills && profile.skills.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-4">
            {profile.skills.slice(0, 4).map((skill, idx) => (
              <span
                key={idx}
                className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-md bg-[var(--color-laburante-surface-alt)] text-[var(--color-laburante-text-secondary)] border border-[var(--color-laburante-border)]/60 font-medium"
              >
                {skill}
              </span>
            ))}
            {profile.skills.length > 4 && (
              <span className="text-xs px-2 py-1 text-[var(--color-laburante-text-muted)]">
                +{profile.skills.length - 4}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Footer: Modality + View Profile CTA */}
      <div className="pt-4 border-t border-[var(--color-laburante-border)]/70 flex items-center justify-between text-xs mt-2">
        <div className="flex items-center gap-3 text-[var(--color-laburante-text-muted)] font-medium">
          <Briefcase size={13} />
          <span>{formatModality(profile.modalidad, profile.hybrid_presencial_pct, profile.hybrid_remoto_pct)}</span>
          {!!profile.review_count && <span className="inline-flex items-center gap-1 text-amber-700" title="Reseñas publicadas"><ReviewStars value={profile.review_average || 0} size={13} /> {formatRating(profile.review_average)} · {profile.review_count}</span>}
        </div>
        <Link
          to={`/p/${profile.slug}`}
          className="font-heading font-semibold text-sm text-[var(--color-laburante-indigo)] group-hover:underline flex items-center gap-1"
        >
          Ver perfil →
        </Link>
      </div>
    </article>
  )
}
