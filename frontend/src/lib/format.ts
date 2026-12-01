export function formatDuration(seconds: number | null | undefined, opts: { short?: boolean } = {}): string {
  if (seconds == null) return '—'
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return opts.short ? `${s}s` : s === 0 ? 'now' : `${s} sec`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  const rm = m % 60
  return rm ? `${h} h ${rm} min` : `${h} h`
}

/** Customer-facing estimate: rounded, never falsely precise. */
export function formatEta(seconds: number | null | undefined): string {
  if (seconds == null) return '—'
  if (seconds < 60) return 'Less than a minute'
  const m = Math.ceil(seconds / 60)
  if (m < 10) return `About ${m} min`
  if (m < 60) return `About ${Math.round(m / 5) * 5} min`
  const h = Math.floor(m / 60)
  const rm = Math.round((m % 60) / 15) * 15
  return rm ? `About ${h} h ${rm} min` : `About ${h} h`
}

export function timeOfDay(iso: string | null | undefined, tz?: string): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: tz })
}

export function relativeTime(iso: string, now = Date.now()): string {
  const diff = Math.round((now - new Date(iso).getTime()) / 1000)
  if (diff < 45) return 'just now'
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`
  return new Date(iso).toLocaleDateString()
}

export function hourLabel(h: number): string {
  const suffix = h < 12 ? 'am' : 'pm'
  const v = h % 12 === 0 ? 12 : h % 12
  return `${v}${suffix}`
}

export function percent(v: number | null | undefined): string {
  return v == null ? '—' : `${Math.round(v * 100)}%`
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('')
}

export const ORG_KIND_LABEL: Record<string, string> = {
  clinic: 'Clinic',
  college_office: 'College office',
  service_centre: 'Service centre',
  small_business: 'Small business',
  other: 'Other',
}

export const TOKEN_STATUS_LABEL: Record<string, string> = {
  waiting: 'Waiting',
  called: 'Called',
  serving: 'Serving',
  completed: 'Completed',
  skipped: 'Skipped',
  cancelled: 'Cancelled',
}

export function newIdempotencyKey(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
