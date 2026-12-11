import { useEffect, useState } from 'react'
import { Check, Copy, MessageCircle, Share2, X } from 'lucide-react'

interface ProfileShareButtonProps {
  url: string
  name: string
  compact?: boolean
}

export default function ProfileShareButton({ url, name, compact = false }: ProfileShareButtonProps) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open])

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      const textarea = document.createElement('textarea')
      textarea.value = url
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand('copy')
      textarea.remove()
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  const nativeShare = async () => {
    if (!navigator.share) return copyLink()
    try {
      await navigator.share({
        title: `Perfil de ${name} · LABURANTE`,
        text: `Te comparto el perfil de ${name} en LABURANTE.`,
        url,
      })
      setOpen(false)
    } catch (error) {
      if ((error as Error).name !== 'AbortError') await copyLink()
    }
  }

  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(`Te comparto el perfil de ${name} en LABURANTE: ${url}`)}`

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={`inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] font-heading font-semibold text-[var(--color-laburante-text)] transition-colors hover:bg-[var(--color-laburante-surface-alt)] ${compact ? 'h-10 w-10' : 'min-h-11 px-3.5 text-xs'}`}
        title="Compartir perfil"
      >
        <Share2 size={compact ? 18 : 15} aria-hidden="true" />
        {!compact && 'Compartir'}
      </button>

      {open && (
        <>
          <button type="button" className="fixed inset-0 z-30 cursor-default" aria-label="Cerrar opciones para compartir" onClick={() => setOpen(false)} />
          <div role="dialog" aria-label={`Compartir perfil de ${name}`} className="absolute right-0 top-[calc(100%+0.5rem)] z-40 w-64 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-2 shadow-xl">
            <div className="flex items-center justify-between px-2 py-1.5">
              <p className="text-xs font-bold text-[var(--color-laburante-text)]">Compartir perfil</p>
              <button type="button" onClick={() => setOpen(false)} aria-label="Cerrar" className="rounded-lg p-1 text-[var(--color-laburante-text-muted)] hover:bg-[var(--color-laburante-surface-alt)]"><X size={14} /></button>
            </div>
            <div className="space-y-1">
              <button type="button" onClick={nativeShare} className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2.5 text-left text-xs font-semibold text-[var(--color-laburante-text)] hover:bg-[var(--color-laburante-surface-alt)]"><Share2 size={15} /> Compartir con otra app</button>
              <button type="button" onClick={copyLink} className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2.5 text-left text-xs font-semibold text-[var(--color-laburante-text)] hover:bg-[var(--color-laburante-surface-alt)]">{copied ? <Check size={15} className="text-emerald-600" /> : <Copy size={15} />} {copied ? 'Enlace copiado' : 'Copiar enlace'}</button>
              <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-xl px-2.5 py-2.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"><MessageCircle size={15} /> Enviar por WhatsApp</a>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
