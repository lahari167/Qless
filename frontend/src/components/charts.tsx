import clsx from 'clsx'
import { useState, type ReactNode } from 'react'

export interface BarDatum {
  key: string
  label: string
  /** Full bar value (e.g. joined). */
  value: number
  /** Optional darker inner portion (e.g. completed of joined). */
  part?: number
  highlight?: boolean
  readout: ReactNode
}

function niceMax(v: number): number {
  if (v <= 0) return 1
  const pow = 10 ** Math.floor(Math.log10(v))
  const n = v / pow
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10
  return step * pow
}

/**
 * Bar chart built from plain elements so it stays crisp at any width.
 * Hover or focus a bar to update the readout line; the data is also exposed as a table to
 * screen readers.
 */
export function BarChart({
  data,
  height = 160,
  labelEvery = 1,
  summary,
  legend,
  caption,
}: {
  data: BarDatum[]
  height?: number
  labelEvery?: number
  summary: ReactNode
  legend?: ReactNode
  caption: string
}) {
  const [active, setActive] = useState<number | null>(null)
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)))
  const current = active != null ? data[active] : null

  return (
    <figure className="m-0">
      <div className="flex min-h-10 items-start justify-between gap-4" aria-live="polite">
        <div className="text-[13px] text-ink-2">{current ? current.readout : summary}</div>
        {legend}
      </div>
      <div className="relative mt-3" style={{ height }} onMouseLeave={() => setActive(null)}>
        {/* three baselines: 0, half, max */}
        {[0, 0.5, 1].map((f) => (
          <div key={f} className="pointer-events-none absolute inset-x-0 border-t border-line" style={{ bottom: `${f * 100}%` }}>
            <span className="absolute -top-2 right-0 bg-surface pl-1 font-mono text-[10px] tabular text-ink-3">
              {f === 0 ? '' : Math.round(max * f)}
            </span>
          </div>
        ))}
        <div className="absolute inset-0 right-7 flex items-end gap-[3px]">
          {data.map((d, i) => {
            const h = (d.value / max) * 100
            const p = d.part != null && d.value > 0 ? (d.part / d.value) * 100 : null
            return (
              <button
                key={d.key}
                type="button"
                className="group relative flex h-full min-w-0 flex-1 items-end focus-visible:outline-offset-0"
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                aria-label={`${d.label}: ${d.value}`}
              >
                <span
                  className={clsx(
                    'relative flex w-full flex-col justify-end overflow-hidden rounded-t-[2px] transition-colors duration-100',
                    d.highlight ? 'bg-accent/45' : 'bg-accent/20',
                    active === i && 'bg-accent/55',
                  )}
                  style={{ height: `${Math.max(h, d.value > 0 ? 1.5 : 0)}%` }}
                >
                  {p != null && <span className="w-full bg-accent" style={{ height: `${p}%` }} />}
                </span>
              </button>
            )
          })}
        </div>
      </div>
      <div className="mr-7 mt-2 flex gap-[3px]" aria-hidden>
        {data.map((d, i) => (
          <span key={d.key} className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center font-mono text-[10px] text-ink-3">
            {i % labelEvery === 0 ? d.label : ''}
          </span>
        ))}
      </div>
      <figcaption className="sr-only">{caption}</figcaption>
      <table className="sr-only">
        <tbody>
          {data.map((d) => (
            <tr key={d.key}>
              <th scope="row">{d.label}</th>
              <td>{d.value}</td>
              {d.part != null && <td>{d.part}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

export function LegendItem({ tone, children }: { tone: 'strong' | 'light'; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-3">
      <span className={clsx('size-2 rounded-[2px]', tone === 'strong' ? 'bg-accent' : 'bg-accent/20')} aria-hidden />
      {children}
    </span>
  )
}

/** Horizontal proportion bar used in tables (e.g. share of tokens). */
export function ShareBar({ value, max }: { value: number; max: number }) {
  const w = max > 0 ? (value / max) * 100 : 0
  return (
    <span className="block h-1.5 w-full overflow-hidden rounded-full bg-subtle" aria-hidden>
      <span className="block h-full rounded-full bg-accent/60" style={{ width: `${w}%` }} />
    </span>
  )
}
