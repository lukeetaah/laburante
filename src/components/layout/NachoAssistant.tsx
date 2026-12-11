import { createElement, useEffect, useState } from 'react'
import { HardHat, MessageCircle } from 'lucide-react'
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
          {createElement('elevenlabs-convai', {
            'agent-id': AGENT_ID,
            variant: 'expanded',
            dismissible: 'true',
            'action-text': 'Hablá con Nacho',
            'start-call-text': 'Empezar conversación',
            'end-call-text': 'Finalizar conversación',
            'expand-text': 'Abrir chat',
          })}
        </section>
      )}

      <button
        type="button"
        onClick={() => {
          if (!open) {
            setOpen(true)
            setMinimized(false)
            return
          }
          setMinimized((current) => !current)
        }}
        className="nacho-assistant-launcher group fixed bottom-5 right-5 z-[60] flex h-16 w-16 items-center justify-center rounded-full border-4 border-[#fff4d6] bg-[#f5a623] shadow-xl shadow-amber-900/25 transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#f5a623] sm:bottom-6 sm:right-6"
        aria-label={!open ? 'Hablar con Nacho' : minimized ? 'Volver a la conversación con Nacho' : 'Minimizar Nacho'}
        title={!open ? 'Hablá con Nacho' : minimized ? 'Volver a la conversación con Nacho' : 'Minimizar Nacho'}
      >
        <HardHat className="h-9 w-9 text-[#121324]" strokeWidth={2.5} aria-hidden="true" />
        <span className="pointer-events-none absolute right-full mr-3 hidden whitespace-nowrap rounded-lg bg-[#121324] px-3 py-2 text-xs font-semibold text-white shadow-lg group-hover:block sm:block sm:opacity-0 sm:transition-opacity sm:group-hover:opacity-100">{!open || minimized ? 'Hablá con Nacho' : 'Minimizar Nacho'}</span>
        <MessageCircle className="absolute -bottom-0.5 -right-0.5 rounded-full bg-[#121324] p-1 text-white" size={22} aria-hidden="true" />
      </button>
    </>
  )
}
