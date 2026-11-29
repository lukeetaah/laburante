const CRAWLER_UA_RE =
  /bot|crawler|spider|slurp|bingpreview|facebookexternalhit|facebot|whatsapp|telegrambot|twitterbot|linkedinbot|slackbot|discordbot|pinterest|applebot|headless|phantomjs|puppeteer|playwright|selenium|curl|wget|python-requests|node-fetch|axios|go-http-client|lighthouse|pagespeed|gtmetrix|uptime|pingdom/i

const VALID_VIEWER_TOKEN_RE = /^[a-zA-Z0-9_-]{16,128}$/

export function isAutomatedRequestHeaders(headers: Headers): boolean {
  const purpose = (headers.get('Sec-Purpose') || headers.get('Purpose') || '').toLowerCase()
  if (purpose.includes('prefetch') || purpose.includes('preview')) {
    return true
  }

  const ua = headers.get('User-Agent') || ''
  if (!ua.trim() || CRAWLER_UA_RE.test(ua)) {
    return true
  }

  return false
}

export function extractClientIp(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for') || ''
  const firstIp = forwarded.split(',')[0]?.trim() || ''
  const cfIp = headers.get('cf-connecting-ip')?.trim() || ''
  const realIp = headers.get('x-real-ip')?.trim() || ''
  return firstIp || cfIp || realIp
}

export function normalizeViewerToken(rawToken: unknown): string | null {
  if (typeof rawToken !== 'string') return null
  const trimmed = rawToken.trim()
  return VALID_VIEWER_TOKEN_RE.test(trimmed) ? trimmed : null
}

/**
 * Prioriza un viewer_token aleatorio y efímero para evitar fusionar visitantes distintos
 * detrás de una misma IP compartida (CGNAT/WiFi). Si no hay token válido, usa IP.
 * Si faltan ambos, devuelve null para evitar un bucket compartido 'anonymous-client'.
 */
export function resolveEphemeralDedupeSeed(headers: Headers, rawToken: unknown): {
  seed: string | null
  hasValidToken: boolean
  ip: string
} {
  const ip = extractClientIp(headers)
  const token = normalizeViewerToken(rawToken)
  if (token) {
    return { seed: `token:${token}`, hasValidToken: true, ip }
  }
  if (ip) {
    return { seed: `ip:${ip}`, hasValidToken: false, ip }
  }
  return { seed: null, hasValidToken: false, ip: '' }
}

/**
 * Calcula HMAC-SHA256 con secreto del servidor para evitar reversibilidad y enumeración.
 */
export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message))
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

interface RateBucket {
  count: number
  resetAt: number
  tokens: Set<string>
}

export interface BurstRateLimitResult {
  allowed: boolean
  reason?: 'burst_limit' | 'token_rotation_limit'
}

/**
 * Limitador de tasa en memoria por ventana corta (sin tablas adicionales ni dependencia de CORS).
 * Protege contra ráfagas entre distintas tarjetas y rotación de viewer_token desde una misma IP.
 */
export class EphemeralBurstRateLimiter {
  private readonly buckets = new Map<string, RateBucket>()
  private readonly maxRequestsPerWindow: number
  private readonly maxDistinctTokensPerWindow: number
  private readonly windowMs: number
  private readonly maxEntries: number

  constructor(options?: {
    maxRequestsPerWindow?: number
    maxDistinctTokensPerWindow?: number
    windowMs?: number
    maxEntries?: number
  }) {
    this.maxRequestsPerWindow = options?.maxRequestsPerWindow ?? 25
    this.maxDistinctTokensPerWindow = options?.maxDistinctTokensPerWindow ?? 8
    this.windowMs = options?.windowMs ?? 60_000
    this.maxEntries = options?.maxEntries ?? 2000
  }

  check(clientKey: string, viewerToken: string | null, now = Date.now()): BurstRateLimitResult {
    this.pruneIfNeeded(now)

    let bucket = this.buckets.get(clientKey)
    if (!bucket || now >= bucket.resetAt) {
      bucket = {
        count: 0,
        resetAt: now + this.windowMs,
        tokens: new Set<string>(),
      }
      this.buckets.set(clientKey, bucket)
    }

    if (bucket.count >= this.maxRequestsPerWindow) {
      return { allowed: false, reason: 'burst_limit' }
    }

    if (viewerToken) {
      if (!bucket.tokens.has(viewerToken) && bucket.tokens.size >= this.maxDistinctTokensPerWindow) {
        return { allowed: false, reason: 'token_rotation_limit' }
      }
      bucket.tokens.add(viewerToken)
    }

    bucket.count += 1
    return { allowed: true }
  }

  private pruneIfNeeded(now: number): void {
    if (this.buckets.size < this.maxEntries) return
    for (const [key, bucket] of this.buckets.entries()) {
      if (now >= bucket.resetAt) {
        this.buckets.delete(key)
      }
    }
    if (this.buckets.size >= this.maxEntries) {
      const oldestKey = this.buckets.keys().next().value
      if (oldestKey) this.buckets.delete(oldestKey)
    }
  }
}
