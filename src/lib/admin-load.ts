export type AdminModuleStatus = 'success' | 'error' | 'timeout'

export type AdminModuleResult<T> =
  | { status: 'success'; data: T; durationMs: number }
  | { status: 'error' | 'timeout'; error: unknown; durationMs: number }

function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

export function createAdminModuleTimeout(moduleName: string) {
  const error = new Error(`admin_module_timeout:${moduleName}`)
  error.name = 'AdminModuleTimeout'
  return error
}

export async function runAdminModule<T>(moduleName: string, task: () => Promise<T>, timeoutMs: number): Promise<AdminModuleResult<T>> {
  const startedAt = now()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const data = await Promise.race([
      Promise.resolve().then(task),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(createAdminModuleTimeout(moduleName)), timeoutMs)
      }),
    ])
    return { status: 'success', data, durationMs: Math.round(now() - startedAt) }
  } catch (error) {
    const isTimeout = error instanceof Error && error.name === 'AdminModuleTimeout'
    return { status: isTimeout ? 'timeout' : 'error', error, durationMs: Math.round(now() - startedAt) }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export function preserveAdminModuleValue<T>(currentValue: T, result: AdminModuleResult<T>) {
  return result.status === 'success' ? result.data : currentValue
}

export function isCurrentAdminLoad(requestId: number, currentRequestId: number) {
  return requestId === currentRequestId
}
