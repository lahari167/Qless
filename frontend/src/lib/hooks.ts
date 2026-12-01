import type { Query } from '@tanstack/react-query'
import { useEffect, useState, useSyncExternalStore } from 'react'

/**
 * Adaptive polling for TanStack Query's `refetchInterval`.
 * - visible tab: `baseMs`
 * - hidden tab: slow (`hiddenMs`) to save battery and requests
 * - failures: exponential backoff up to 30s
 * - `serverHint`: lets the server shorten/lengthen the interval (e.g. "your turn is near")
 */
export function adaptiveInterval<T>(
  baseMs: number,
  opts: { hiddenMs?: number; serverHint?: (data: T | undefined) => number | undefined } = {},
) {
  return (query: Query<T, Error, T, readonly unknown[]>): number | false => {
    const failures = query.state.fetchFailureCount
    if (failures > 0) return Math.min(baseMs * 2 ** failures, 30_000)
    const hint = opts.serverHint?.(query.state.data)
    if (hint === 0) return false
    const visible = typeof document === 'undefined' || document.visibilityState === 'visible'
    if (!visible) return opts.hiddenMs ?? Math.max(baseMs * 4, 20_000)
    return hint ?? baseMs
  }
}

function subscribeOnline(cb: () => void) {
  window.addEventListener('online', cb)
  window.addEventListener('offline', cb)
  return () => {
    window.removeEventListener('online', cb)
    window.removeEventListener('offline', cb)
  }
}

export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  )
}

/** Re-renders every `ms` so relative times ("3 min ago") stay fresh between polls. */
export function useNow(ms = 15_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms)
    return () => window.clearInterval(id)
  }, [ms])
  return now
}

export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title ? `${title} · QueueLess` : 'QueueLess'
  }, [title])
}
