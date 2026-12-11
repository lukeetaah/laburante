import { useEffect, useState } from 'react'
import { Heart } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuthStore } from '@/stores/auth-store'
import { fetchFavoriteProfileIds, setProfileFavorite } from '@/lib/favorites'

interface FavoriteButtonProps {
  profileId: string
  profileName: string
  initialFavorite?: boolean
  onChange?: (favorite: boolean) => void
  compact?: boolean
}

export default function FavoriteButton({ profileId, profileName, initialFavorite, onChange, compact = false }: FavoriteButtonProps) {
  const [favorite, setFavorite] = useState(Boolean(initialFavorite))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [authPrompt, setAuthPrompt] = useState(false)
  const user = useAuthStore((state) => state.user)

  useEffect(() => {
    let active = true
    if (typeof initialFavorite === 'boolean') {
      setFavorite(initialFavorite)
      return () => { active = false }
    }

    fetchFavoriteProfileIds([profileId]).then(({ ids }) => {
      if (active) setFavorite(ids.has(profileId))
    })
    return () => { active = false }
  }, [initialFavorite, profileId])

  const toggle = async () => {
    if (saving) return
    if (!user) {
      setAuthPrompt(true)
      setError('')
      return
    }
    const next = !favorite
    const previous = favorite
    setFavorite(next)
    setSaving(true)
    setError('')

    const result = await setProfileFavorite(profileId, next)
    setSaving(false)
    if (result.error) {
      setFavorite(previous)
      setError(result.error)
      return
    }
    onChange?.(next)
  }

  const redirect = typeof window !== 'undefined'
    ? `${window.location.pathname}${window.location.search}`
    : '/buscar'

  return (
    <div className="relative">
      <button
        type="button"
        onClick={toggle}
        disabled={saving}
        aria-label={favorite ? `Quitar a ${profileName} de favoritos` : `Agregar a ${profileName} a favoritos`}
        aria-pressed={favorite}
        aria-describedby={authPrompt ? `favorite-auth-${profileId}` : undefined}
        title={error || (!user ? 'Registrate o ingresá para guardar favoritos' : favorite ? 'Quitar de favoritos' : 'Guardar en favoritos')}
        className={`inline-flex items-center justify-center gap-1.5 rounded-xl border font-heading font-semibold transition-colors disabled:cursor-wait disabled:opacity-60 ${compact ? 'h-10 w-10' : 'min-h-11 px-3.5 text-xs'} ${favorite
          ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
          : 'border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] text-[var(--color-laburante-text)] hover:bg-[var(--color-laburante-surface-alt)]'
        }`}
      >
        <Heart size={compact ? 18 : 15} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true" />
        {!compact && (favorite ? 'Guardado' : 'Favoritos')}
      </button>

      {authPrompt && !user && (
        <div id={`favorite-auth-${profileId}`} role="alert" className="absolute bottom-[calc(100%+0.5rem)] right-0 z-50 w-64 rounded-2xl border border-amber-200 bg-white p-3 text-left shadow-xl">
          <p className="text-xs font-semibold text-[var(--color-laburante-text)]">Registrate para guardar favoritos</p>
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--color-laburante-text-secondary)]">Podés ver el corazón, pero necesitás una cuenta para guardar perfiles y recuperarlos después.</p>
          <div className="mt-2 flex gap-2">
            <Link to={`/registrar?redirect=${encodeURIComponent(redirect)}`} onClick={() => setAuthPrompt(false)} className="btn-dark flex-1 rounded-lg px-2 py-2 text-center text-[11px] font-bold">Registrarme</Link>
            <Link to={`/ingresar?redirect=${encodeURIComponent(redirect)}`} onClick={() => setAuthPrompt(false)} className="flex-1 rounded-lg border border-[var(--color-laburante-border)] px-2 py-2 text-center text-[11px] font-semibold text-[var(--color-laburante-text)]">Ingresar</Link>
          </div>
        </div>
      )}
    </div>
  )
}
