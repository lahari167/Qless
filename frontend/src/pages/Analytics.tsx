import { keepPreviousData, useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { useSearchParams } from 'react-router-dom'
import { useQueues } from '../components/AppShell'
import { BarChart, LegendItem, ShareBar } from '../components/charts'
import { EmptyState, ErrorState, PageHeader, Panel, Select, Skeleton } from '../components/ui'
import { api } from '../lib/api'
import { formatDuration, hourLabel, percent } from '../lib/format'
import { useDocumentTitle } from '../lib/hooks'
import type { Analytics as A } from '../lib/types'

const RANGES = [7, 30, 90] as const

function dayLabel(iso: string, long = false) {
  const d = new Date(`${iso}T12:00:00`)
  return d.toLocaleDateString(undefined, long ? { weekday: 'short', day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short' })
}

export default function Analytics() {
  useDocumentTitle('Analytics')
  const [params, setParams] = useSearchParams()
  const days = RANGES.includes(Number(params.get('days')) as 7) ? Number(params.get('days')) : 30
  const queueId = params.get('queue') || null
  const queues = useQueues()

  const q = useQuery({
    queryKey: ['analytics', days, queueId],
    queryFn: () => api<A>(`/analytics?days=${days}${queueId ? `&queue_id=${queueId}` : ''}`),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  })

  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params)
    if (v) next.set(k, v)
    else next.delete(k)
    setParams(next, { replace: true })
  }

  const data = q.data
  const t = data?.totals
  const hourly = data?.hourly ?? []
  const active = hourly.filter((h) => h.joined > 0)
  const hStart = active.length ? Math.min(active[0]!.hour, 8) : 8
  const hEnd = active.length ? Math.max(active[active.length - 1]!.hour, 18) : 18
  const hours = hourly.filter((h) => h.hour >= hStart && h.hour <= hEnd)
  const peak = Math.max(0, ...hours.map((h) => h.joined))
  const daysWithData = data?.daily.filter((d) => d.joined > 0).length || 1
  const maxQueue = Math.max(1, ...(data?.queues.map((x) => x.joined) ?? [1]))
  const maxCounter = Math.max(1, ...(data?.counters.map((x) => x.completed) ?? [1]))

  return (
    <>
      <PageHeader
        title="Analytics"
        description={data ? `${dayLabel(data.start_date, true)} – ${dayLabel(data.end_date, true)} · times in ${data.timezone.replaceAll('_', ' ')}` : 'Queue performance over time'}
        actions={
          <>
            <Select aria-label="Queue" value={queueId ?? ''} onChange={(e) => set('queue', e.target.value || null)} className="h-8 w-auto min-w-44 text-[13px]">
              <option value="">All queues</option>
              {queues.data?.map((x) => (
                <option key={x.id} value={x.id}>{x.name}</option>
              ))}
            </Select>
            <div className="inline-flex rounded-control border border-line-strong bg-surface p-0.5" role="radiogroup" aria-label="Date range">
              {RANGES.map((r) => (
                <button
                  key={r}
                  type="button"
                  role="radio"
                  aria-checked={days === r}
                  onClick={() => set('days', String(r))}
                  className={clsx('h-7 rounded-[4px] px-2.5 text-[13px] font-medium transition-colors', days === r ? 'bg-ink text-white' : 'text-ink-2 hover:bg-subtle')}
                >
                  {r}d
                </button>
              ))}
            </div>
          </>
        }
      />

      {q.isError ? (
        <Panel><ErrorState error={q.error} onRetry={() => q.refetch()} /></Panel>
      ) : (
        <div className={clsx('transition-opacity', q.isPlaceholderData && 'opacity-60')}>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-5 rounded-panel border border-line bg-surface px-4 py-4 sm:grid-cols-3 lg:grid-cols-5">
            {[
              { label: 'Customers', value: t?.joined.toLocaleString(), sub: t ? `${Math.round(t.joined / daysWithData)} per open day` : null },
              { label: 'Served', value: t?.completed.toLocaleString(), sub: t ? `${percent(t.completion_rate)} of joins` : null },
              { label: 'Avg. wait', value: formatDuration(t?.avg_wait_seconds), sub: t ? `90% within ${formatDuration(t.p90_wait_seconds)}` : null },
              { label: 'Avg. service', value: formatDuration(t?.avg_service_seconds), sub: 'start to complete' },
              { label: 'Dropped', value: t ? (t.cancelled + t.skipped).toLocaleString() : undefined, sub: t ? `${t.skipped} no-shows · ${t.cancelled} cancelled` : null },
            ].map((m) => (
              <div key={m.label} className="min-w-0">
                <dt className="text-[12px] font-medium text-ink-3">{m.label}</dt>
                <dd className="mt-1 font-mono text-xl font-medium tabular">{q.isPending ? <Skeleton className="h-6 w-16" /> : m.value}</dd>
                <dd className="mt-0.5 truncate text-[12px] text-ink-3">{q.isPending ? '' : m.sub}</dd>
              </div>
            ))}
          </dl>

          {!q.isPending && t?.joined === 0 ? (
            <Panel className="mt-6">
              <EmptyState title="No customers in this period" body="Charts fill in as customers join and are served. Try a longer range." />
            </Panel>
          ) : (
            <>
              <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
                <Panel title="Customers per day" bodyClassName="px-4 pb-4 pt-3">
                  {q.isPending ? (
                    <Skeleton className="h-[220px] w-full" />
                  ) : (
                    <BarChart
                      caption="Customers joined and served per day"
                      data={data!.daily.map((d) => ({
                        key: d.date,
                        label: dayLabel(d.date),
                        value: d.joined,
                        part: d.completed,
                        readout: (
                          <>
                            <span className="font-medium text-ink">{dayLabel(d.date, true)}</span> · {d.joined} joined · {d.completed} served · avg wait {formatDuration(d.avg_wait_seconds)}
                          </>
                        ),
                      }))}
                      labelEvery={days <= 7 ? 1 : days <= 30 ? 7 : 14}
                      summary={<>Hover a day for details</>}
                      legend={
                        <div className="flex gap-3">
                          <LegendItem tone="strong">Served</LegendItem>
                          <LegendItem tone="light">Joined</LegendItem>
                        </div>
                      }
                    />
                  )}
                </Panel>
                <Panel title="Peak hours" bodyClassName="px-4 pb-4 pt-3">
                  {q.isPending ? (
                    <Skeleton className="h-[220px] w-full" />
                  ) : (
                    <BarChart
                      caption="Customers joining by hour of day"
                      data={hours.map((h) => ({
                        key: String(h.hour),
                        label: hourLabel(h.hour),
                        value: h.joined,
                        highlight: h.joined === peak && peak > 0,
                        readout: (
                          <>
                            <span className="font-medium text-ink">{hourLabel(h.hour)}–{hourLabel((h.hour + 1) % 24)}</span> · {Math.round(h.joined / daysWithData)} per day · avg wait {formatDuration(h.avg_wait_seconds)}
                          </>
                        ),
                      }))}
                      labelEvery={hours.length > 12 ? 2 : 1}
                      summary={
                        t?.peak_hour != null ? (
                          <>
                            Busiest hour <span className="font-medium text-ink">{hourLabel(t.peak_hour)}–{hourLabel((t.peak_hour + 1) % 24)}</span>. Consider opening an extra counter then.
                          </>
                        ) : (
                          'No arrivals'
                        )
                      }
                    />
                  )}
                </Panel>
              </div>

              <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
                <Panel title="By queue">
                  {q.isPending ? null : (
                    <div className="overflow-x-auto">
                      <table className="w-full sm:min-w-[460px] text-left text-sm">
                        <thead>
                          <tr className="border-b border-line text-[12px] text-ink-3">
                            <th className="px-4 py-2 font-medium">Queue</th>
                            <th className="w-28 px-2 py-2 font-medium max-sm:hidden"><span className="sr-only">Share</span></th>
                            <th className="px-2 py-2 text-right font-medium">Joined</th>
                            <th className="px-2 py-2 text-right font-medium">Avg. wait</th>
                            <th className="px-4 py-2 text-right font-medium">Avg. service</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {data!.queues.map((x) => (
                            <tr key={x.queue_id}>
                              <td className="px-4 py-2.5 font-medium">{x.name}</td>
                              <td className="px-2 py-2.5 max-sm:hidden"><ShareBar value={x.joined} max={maxQueue} /></td>
                              <td className="px-2 py-2.5 text-right font-mono tabular">{x.joined.toLocaleString()}</td>
                              <td className="px-2 py-2.5 text-right font-mono tabular text-ink-2">{formatDuration(x.avg_wait_seconds)}</td>
                              <td className="px-4 py-2.5 text-right font-mono tabular text-ink-2">{formatDuration(x.avg_service_seconds)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Panel>
                <Panel title="By counter">
                  {q.isPending ? null : (
                    <div className="overflow-x-auto">
                      <table className="w-full sm:min-w-[460px] text-left text-sm">
                        <thead>
                          <tr className="border-b border-line text-[12px] text-ink-3">
                            <th className="px-4 py-2 font-medium">Counter</th>
                            <th className="w-28 px-2 py-2 font-medium max-sm:hidden"><span className="sr-only">Share</span></th>
                            <th className="px-2 py-2 text-right font-medium">Served</th>
                            <th className="px-4 py-2 text-right font-medium">Avg. service</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {data!.counters.map((x) => (
                            <tr key={x.counter_id}>
                              <td className="px-4 py-2.5">
                                <span className="font-medium">{x.name}</span>
                                <span className="block text-[12px] text-ink-3">{x.queue_name}</span>
                              </td>
                              <td className="px-2 py-2.5 max-sm:hidden"><ShareBar value={x.completed} max={maxCounter} /></td>
                              <td className="px-2 py-2.5 text-right font-mono tabular">{x.completed.toLocaleString()}</td>
                              <td className="px-4 py-2.5 text-right font-mono tabular text-ink-2">{formatDuration(x.avg_service_seconds)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Panel>
              </div>
            </>
          )}
        </div>
      )}
    </>
  )
}
