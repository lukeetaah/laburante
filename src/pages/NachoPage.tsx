import { createElement, useEffect } from 'react'
import { ArrowLeft, Mic2, ShieldCheck, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'
import './NachoPage.css'

const AGENT_ID = 'agent_4601m9jfzxcmftfsa8wqy9yp7jew'
const WIDGET_SCRIPT_ID = 'elevenlabs-convai-widget'

export default function NachoPage() {
  useEffect(() => {
    if (document.getElementById(WIDGET_SCRIPT_ID)) return

    const script = document.createElement('script')
    script.id = WIDGET_SCRIPT_ID
    script.src = 'https://unpkg.com/@elevenlabs/convai-widget-embed'
    script.async = true
    script.type = 'text/javascript'
    document.head.appendChild(script)
  }, [])

  return (
    <div className="nacho-page min-h-screen overflow-hidden bg-[#0f1020] text-white">
      <div className="nacho-page__glow nacho-page__glow--one" aria-hidden="true" />
      <div className="nacho-page__glow nacho-page__glow--two" aria-hidden="true" />

      <header className="relative z-10 border-b border-white/10">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
          <Link to="/" className="font-heading text-lg font-bold tracking-tight text-white transition-opacity hover:opacity-75">
            LABURANTE
          </Link>
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-full border border-white/15 px-3.5 py-2 text-xs font-semibold text-white/75 transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white"
          >
            <ArrowLeft size={14} aria-hidden="true" />
            Volver al inicio
          </Link>
        </div>
      </header>

      <main className="relative z-10 mx-auto grid min-h-[calc(100vh-4rem)] max-w-6xl items-center gap-12 px-5 py-14 sm:px-8 lg:grid-cols-[0.9fr_1.1fr] lg:gap-20 lg:py-20">
        <section className="max-w-xl">
          <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-[#f5a623]/30 bg-[#f5a623]/10 px-3.5 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-[#ffc96e]">
            <span className="h-2 w-2 rounded-full bg-[#f5a623] shadow-[0_0_12px_#f5a623]" aria-hidden="true" />
            IA conversacional de LABURANTE
          </div>

          <h1 className="font-heading text-5xl font-bold leading-[0.98] tracking-[-0.04em] text-white sm:text-7xl">
            Hablá con
            <span className="mt-2 block bg-gradient-to-r from-[#ffc96e] via-[#f5a623] to-[#ff8d67] bg-clip-text text-transparent">
              Nacho.
            </span>
          </h1>

          <p className="mt-7 max-w-lg text-base leading-relaxed text-white/65 sm:text-lg">
            Una conversación directa para ordenar ideas, pensar próximos pasos y encontrar una forma de laburar que te sirva.
          </p>

          <div className="mt-10 grid gap-4 sm:grid-cols-3 lg:grid-cols-1">
            <div className="flex items-center gap-3 text-sm text-white/70">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-[#ffc96e]">
                <Mic2 size={17} aria-hidden="true" />
              </span>
              Conversación por voz
            </div>
            <div className="flex items-center gap-3 text-sm text-white/70">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-[#ffc96e]">
                <Sparkles size={17} aria-hidden="true" />
              </span>
              Ideas claras, sin vueltas
            </div>
            <div className="flex items-center gap-3 text-sm text-white/70">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-[#ffc96e]">
                <ShieldCheck size={17} aria-hidden="true" />
              </span>
              Un espacio para vos
            </div>
          </div>
        </section>

        <section className="nacho-conversation-card rounded-[2rem] border border-white/15 bg-white/[0.08] p-3 shadow-2xl shadow-black/30 backdrop-blur-xl sm:p-5" aria-label="Conversación con Nacho">
          <div className="rounded-[1.5rem] border border-white/10 bg-[#17182c]/90 px-5 py-6 sm:px-8 sm:py-8">
            <div className="mb-8 flex items-center gap-3 border-b border-white/10 pb-5">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-[#f5a623] to-[#ff7b64] text-lg font-bold text-[#17182c] shadow-lg shadow-[#f5a623]/20">
                N
              </div>
              <div>
                <p className="font-heading font-semibold text-white">Nacho</p>
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-white/45">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#4ade80]" aria-hidden="true" />
                  Listo para escucharte
                </p>
              </div>
            </div>

            <p className="max-w-md text-sm leading-relaxed text-white/60 sm:text-base">
              Cuando estés listo, tocá el botón de conversación y empezá a hablar. Podés arrancar por donde quieras.
            </p>

            <div className="nacho-widget-shell mt-8 flex min-h-24 items-center justify-center rounded-2xl border border-dashed border-[#f5a623]/35 bg-[#f5a623]/[0.06] p-4">
              {createElement('elevenlabs-convai', { 'agent-id': AGENT_ID })}
            </div>

            <p className="mt-5 text-center text-[11px] leading-relaxed text-white/35">
              La conversación se inicia y controla desde el widget de ElevenLabs.
              <br />No compartas información sensible o contraseñas.
            </p>
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-white/10 px-5 py-5 text-center text-xs text-white/35">
        LABURANTE · Personas que saben hacer cosas, personas que necesitan que se hagan.
      </footer>
    </div>
  )
}
