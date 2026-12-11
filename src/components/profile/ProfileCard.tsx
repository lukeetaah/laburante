import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { MapPin, Briefcase, X } from 'lucide-react'
import type { ProfileWithDetails } from '@/stores/profile-store'
import { formatModality } from '@/lib/profile-format'
import { formatProfileLocation } from '@/lib/profile-location'
import { formatRating } from '@/lib/rating-format'
import { getCanonicalCardUrl } from '@/lib/digital-card'
import { shouldShowProfileCardQr } from '@/lib/digital-card-rules'
import { generateQrSvgString } from '@/lib/qr-service'
import FavoriteButton from './FavoriteButton'
import ProfileShareButton from './ProfileShareButton'
import ReviewStars from './ReviewStars'

interface ProfileCardProps {
  profile: ProfileWithDetails
  favorite?: boolean
  onFavoriteChange?: (favorite: boolean) => void
}

export default function ProfileCard({ profile, favorite, onFavoriteChange }: ProfileCardProps) {
  const showQr = shouldShowProfileCardQr(profile)
  const cardKey = profile.public_card_key?.trim() || ''
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://laburante.ar'
  const cardUrl = cardKey ? getCanonicalCardUrl(cardKey) : `${origin}/p/${profile.slug}`
  const [qrSvg, setQrSvg] = useState('')
  const [qrOpen, setQrOpen] = useState(false)

  useEffect(() => {
    let active = true
    if (!showQr || !cardKey) {
      setQrSvg('')
      return () => { active = false }
    }
    generateQrSvgString(cardUrl, { margin: 2, width: 256 })
      .then((svg) => { if (active) setQrSvg(svg) })
      .catch(() => { if (active) setQrSvg('') })
    return () => { active = false }
  }, [cardKey, cardUrl, showQr])

  return (
    <article className="group relative flex flex-col justify-between rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--color-laburante-border-hover)] hover:shadow-md sm:p-6">
      {showQr && qrSvg && (
        <button
          type="button"
          onClick={() => setQrOpen(true)}
          aria-label={`Ampliar el código QR de la tarjeta de ${profile.name}`}
          title="Ampliar código QR"
          className="absolute right-4 top-4 z-10 flex h-[76px] w-[76px] items-center justify-center rounded-xl border border-slate-200 bg-white p-1 shadow-sm transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-laburante-indigo)] sm:h-[84px] sm:w-[84px]"
        >
          <span className="block h-full w-full [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qrSvg }} aria-hidden="true" />
        </button>
      )}
      <div>
        {/* Header: Name + Location */}
        <div className="flex items-start gap-4 mb-3">
          <div className="h-12 w-12 overflow-hidden rounded-full bg-[var(--color-laburante-surface-alt)] border border-[var(--color-laburante-border)] flex items-center justify-center font-heading font-bold text-lg text-[var(--color-laburante-text)] flex-shrink-0">
            {profile.photo_url ? <img src={profile.photo_url} alt={`Foto de ${profile.name}`} className="h-full w-full object-cover" /> : profile.name.charAt(0)}
          </div>
          <div className={`${showQr ? 'pr-24' : ''} min-w-0 flex-1`}>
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
        <div className="flex items-center gap-1.5">
          <FavoriteButton profileId={profile.id} profileName={profile.name} initialFavorite={favorite} onChange={onFavoriteChange} compact />
          <ProfileShareButton url={cardUrl} name={profile.name} compact />
          <Link to={`/p/${profile.slug}`} className="hidden font-heading text-sm font-semibold text-[var(--color-laburante-indigo)] group-hover:underline sm:inline-flex sm:items-center sm:gap-1">
            Ver perfil →
          </Link>
        </div>
      </div>

      {qrOpen && qrSvg && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true" aria-label={`Código QR de ${profile.name}`}>
          <button type="button" className="absolute inset-0 cursor-default" aria-label="Cerrar código QR" onClick={() => setQrOpen(false)} />
          <div className="relative z-10 w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-2xl">
            <button type="button" onClick={() => setQrOpen(false)} aria-label="Cerrar" className="absolute right-3 top-3 rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
            <p className="pr-6 text-left text-xs font-bold uppercase tracking-wider text-slate-500">Tarjeta digital</p>
            <h3 className="mt-1 text-left font-heading text-lg font-bold text-slate-900">Escaneá la tarjeta de {profile.name}</h3>
            <div className="mx-auto mt-5 flex aspect-square max-w-[280px] items-center justify-center rounded-2xl border border-slate-200 bg-white p-3" dangerouslySetInnerHTML={{ __html: qrSvg }} />
            <Link to={`/t/${encodeURIComponent(cardKey)}`} onClick={() => setQrOpen(false)} className="btn-dark mt-5 inline-flex w-full items-center justify-center rounded-xl px-4 py-3 text-xs font-bold">Abrir tarjeta digital</Link>
          </div>
        </div>
      )}
    </article>
  )
}
