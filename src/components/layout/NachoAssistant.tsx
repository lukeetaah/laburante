import { createElement, useEffect, useState } from 'react'
import { HardHat, MessageCircle } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { useAuthStore } from '@/stores/auth-store'
import './NachoAssistant.css'

const AGENT_ID = 'agent_4601m9jfzxcmftfsa8wqy9yp7jew'
const WIDGET_SCRIPT_ID = 'elevenlabs-convai-widget'
const HIDDEN_ROUTES = ['/ingresar', '/registrar', '/recuperar-contrasena', '/restablecer-contrasena', '/admin']

function ensureWidgetScript() {
  if (customElements.get('elevenlabs-convai')) return Promise.resolve()

  const existingScript = document.getElementById(WIDGET_SCRIPT_ID)
  if (existingScript) return customElements.whenDefined('elevenlabs-convai')

  const script = document.createElement('script')
  script.id = WIDGET_SCRIPT_ID
  script.src = 'https://unpkg.com/@elevenlabs/convai-widget-embed'
  script.async = true
  script.type = 'text/javascript'
  document.head.appendChild(script)
  return customElements.whenDefined('elevenlabs-convai')
}

export default function NachoAssistant() {
  const location = useLocation()
  const user = useAuthStore((state) => state.user)
  const [open, setOpen] = useState(false)
  const [minimized, setMinimized] = useState(false)
  const [widgetReady, setWidgetReady] = useState(false)
  const [authPromptOpen, setAuthPromptOpen] = useState(false)
  const [isMobile, setIsMobile] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches
  ))

  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 640px)')
    const syncViewport = () => setIsMobile(mediaQuery.matches)
    syncViewport()
    mediaQuery.addEventListener?.('change', syncViewport)
    return () => mediaQuery.removeEventListener?.('change', syncViewport)
  }, [])

  useEffect(() => {
    if (!open || !user) return

    let active = true
    void ensureWidgetScript().then(() => {
      if (active) setWidgetReady(true)
    })
    return () => {
      active = false
    }
  }, [open, user])

  useEffect(() => {
    if (user) return
    setOpen(false)
    setMinimized(false)
    setWidgetReady(false)
  }, [user])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open])

  if (HIDDEN_ROUTES.includes(location.pathname)) return null

  const redirectPath = `${location.pathname}${location.search}${location.hash}`
  const loginHref = `/ingresar?redirect=${encodeURIComponent(redirectPath)}`
  const registerHref = `/registrar?redirect=${encodeURIComponent(redirectPath)}`

  return (
    <>
      {open && Boolean(user) && widgetReady && (
        <section className={`nacho-assistant-panel ${isMobile ? 'nacho-assistant-panel--mobile' : ''} ${minimized ? 'nacho-assistant-panel--minimized' : ''}`} role="dialog" aria-label="Conversación con Nacho" aria-hidden={minimized}>
          {createElement('elevenlabs-convai', {
            'agent-id': AGENT_ID,
            variant: 'full',
            ...(isMobile ? { layout: 'page' } : {}),
            'default-size': 'expanded',
            'use-rtc': 'true',
            'show-resize-button': 'false',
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
          if (!user) {
            setAuthPromptOpen(true)
            return
          }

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

      {authPromptOpen && !user && (
        <section className="nacho-auth-prompt" role="dialog" aria-modal="true" aria-labelledby="nacho-auth-prompt-title">
          <div className="nacho-auth-prompt__header">
            <span className="nacho-auth-prompt__icon" aria-hidden="true"><HardHat size={22} strokeWidth={2.5} /></span>
            <div>
              <h2 id="nacho-auth-prompt-title">Ingresá para hablar con Nacho</h2>
              <p>Registrate o iniciá sesión gratis para usar la conversación.</p>
            </div>
          </div>
          <div className="nacho-auth-prompt__actions">
            <Link className="nacho-auth-prompt__primary" to={loginHref}>Ingresar</Link>
            <Link className="nacho-auth-prompt__secondary" to={registerHref}>Registrarme</Link>
          </div>
          <button className="nacho-auth-prompt__dismiss" type="button" onClick={() => setAuthPromptOpen(false)}>Ahora no</button>
        </section>
      )}
    </>
  )
}
