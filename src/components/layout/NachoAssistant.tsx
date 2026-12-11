import { createElement, useEffect, useState } from 'react'
import { MessageCircle, Minus, X } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import './NachoAssistant.css'

const AGENT_ID = 'agent_4601m9jfzxcmftfsa8wqy9yp7jew'
const WIDGET_SCRIPT_ID = 'elevenlabs-convai-widget'
const OPEN_EVENT = 'laburante:open-nacho'
const HIDDEN_ROUTES = ['/ingresar', '/registrar', '/recuperar-contrasena', '/restablecer-contrasena', '/admin']

function ensureWidgetScript() {
  if (document.getElementById(WIDGET_SCRIPT_ID)) return
  const script = document.createElement('script')
  script.id = WIDGET_SCRIPT_ID
  script.src = 'https://unpkg.com/@elevenlabs/convai-widget-embed'
  script.async = true
  script.type = 'text/javascript'
  document.head.appendChild(script)
}

export function requestNachoOpen() {
  window.dispatchEvent(new Event(OPEN_EVENT))
}

function HelmetIcon() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className="h-9 w-9">
      <path fill="#f5a623" d="M10 26c0-9.4 6.2-16 14-16s14 6.6 14 16v4H10v-4Z" />
      <path fill="#e09510" d="M7 28h34v6H7z" />
      <path fill="#ffc96e" d="M13 20h22v4H13z" opacity=".75" />
      <path fill="#f5a623" d="M15 34h4v5h-4zM29 34h4v5h-4z" />
      <circle cx="35" cy="14" r="2" fill="#fff4d6" />
    </svg>
  )
}

export default function NachoAssistant() {
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const [minimized, setMinimized] = useState(false)

  useEffect(() => {
    const handleOpen = () => {
      setOpen(true)
      setMinimized(false)
    }
    window.addEventListener(OPEN_EVENT, handleOpen)
    return () => window.removeEventListener(OPEN_EVENT, handleOpen)
  }, [])

  useEffect(() => {
    if (!open) return
    ensureWidgetScript()
  }, [open])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open])

  if (HIDDEN_ROUTES.includes(location.pathname)) return null

  return (
    <>
      {open && (
        <section className={`nacho-assistant-panel ${minimized ? 'nacho-assistant-panel--minimized' : ''}`} role="dialog" aria-label="Conversación con Nacho" aria-hidden={minimized}>
          <div className="flex items-center justify-between border-b border-[var(--color-laburante-border)] bg-[#121324] px-4 py-3 text-white">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#f5a623] text-sm font-black text-[#121324]">N</div>
              <div>
                <p className="font-heading text-sm font-bold">Nacho</p>
                <p className="text-[10px] text-white/60">Tu asistente de LABURANTE</p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => setMinimized(true)} className="rounded-lg p-2 text-white/70 hover:bg-white/10 hover:text-white" aria-label="Minimizar Nacho"><Minus size={15} /></button>
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-2 text-white/70 hover:bg-white/10 hover:text-white" aria-label="Cerrar Nacho"><X size={15} /></button>
            </div>
          </div>
          <div className="nacho-assistant-content">
            <p className="mb-3 text-xs leading-relaxed text-[var(--color-laburante-text-secondary)]">
              Hablá con Nacho para entender LABURANTE, mejorar tu perfil o encontrar el próximo paso.
            </p>
            {createElement('elevenlabs-convai', {
              'agent-id': AGENT_ID,
              variant: 'expanded',
              dismissible: 'true',
              'action-text': 'Hablá con Nacho',
              'start-call-text': 'Empezar conversación',
              'end-call-text': 'Finalizar conversación',
              'expand-text': 'Abrir chat',
            })}
            <p className="mt-3 text-[10px] leading-relaxed text-[var(--color-laburante-text-muted)]">
              El micrófono se inicia solo cuando vos lo activás desde el widget. No compartas contraseñas ni datos sensibles.
            </p>
          </div>
        </section>
      )}

      <button
        type="button"
        onClick={() => {
          setOpen(true)
          setMinimized(false)
        }}
        className="nacho-assistant-launcher group fixed bottom-5 right-5 z-[60] flex h-16 w-16 items-center justify-center rounded-full border-4 border-[#fff4d6] bg-[#f5a623] shadow-xl shadow-amber-900/25 transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#f5a623] sm:bottom-6 sm:right-6"
        aria-label={open ? 'Volver a la conversación con Nacho' : 'Hablar con Nacho'}
        title="Hablá con Nacho"
      >
        <HelmetIcon />
        <span className="pointer-events-none absolute right-full mr-3 hidden whitespace-nowrap rounded-lg bg-[#121324] px-3 py-2 text-xs font-semibold text-white shadow-lg group-hover:block sm:block sm:opacity-0 sm:transition-opacity sm:group-hover:opacity-100">Hablá con Nacho</span>
        <MessageCircle className="absolute -bottom-0.5 -right-0.5 rounded-full bg-[#121324] p-1 text-white" size={22} aria-hidden="true" />
      </button>
    </>
  )
}
