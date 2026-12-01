import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, Plus } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useQueues } from '../components/AppShell'
import { BarChart } from '../components/charts'
import { EmptyState, LinkButton, ErrorState, PageHeader, Panel, QueueStatusLabel, Skeleton, SkeletonRows } from '../components/ui'
import { api } from '../lib/api'
import { formatDuration, hourLabel, relativeTime, TOKEN_STATUS_LABEL } from '../lib/format'
import { adaptiveInterval, useDocumentTitle, useNow } from '../lib/hooks'
import { canManage, useSession } from '../lib/session'
import type { Activity, Analytics } from '../lib/types'

function greeting(d = new Date()) {
  const h = d.getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

function activityText(a: Activity) {
  switch (a.to_status) {
    case 'waiting':
      return a.from_status ? 'returned to the queue' : 'joined'
    case 'called':
      return `called to ${a.counter_name ?? 'a counter'}`
    case 'serving':
      return `being served at ${a.counter_name ?? 'a counter'}`
    case 'completed':
      return 'completed'
    case 'skipped':
      return 'skipped (no-show)'
    case 'cancelled':
      return a.actor_name ? 'cancelled by staff' : 'cancelled'
    default:
      return TOKEN_STATUS_LABEL[a.to_status]
  }
}

export default function Dashboard() {
  useDocumentTitle('Overview')
  const { data: session } = useSession()
  const now = useNow(30_000)
  const queues = useQueues()
  const today = useQuery({
    queryKey: ['analytics', 1, null],
    queryFn: () => api<Analytics>('/analytics?days=1'),
    refetchInterval: adaptiveInterval(30_000),
  })
  const activity = useQuery({
    queryKey: ['activity'],
    queryFn: () => api<Activity[]>('/organization/activity?limit=14'),
    refetchInterval: adaptiveInterval(8_000),
  })

  const list = queues.data ?? []
  const waiting = list.reduce((s, q) => s + (q.stats?.waiting ?? 0), 0)
  const serving = list.reduce((s, q) => s + (q.stats?.active ?? 0), 0)
  const counters = list.reduce((s, q) => s + q.counters.filter((c) => c.is_active).length, 0)
  const t = today.data?.totals

  const hours = today.data?.hourly ?? []
  const firstActive = hours.findIndex((h) => h.joined > 0)
  const lastActive = hours.length - 1 - [...hours].reverse().findIndex((h) => h.joined > 0)
  const span = firstActive === -1 ? hours.slice(8, 19) : hours.slice(Math.min(firstActive, 8), Math.max(lastActive, 18) + 1)
  const peak = span.reduce((m, h) => (h.joined > m ? h.joined : m), 0)

  return (
    <>
      <PageHeader
        title={`${greeting(new Date(now))}, ${session?.user.full_name.split(' ')[0] ?? ''}`}
        description={`${session?.organization?.name} · ${new Date(now).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}`}
        actions={
          canManage(session?.role ?? null) && (
            <LinkButton to="/app/queues?new=1" variant="primary" icon={<Plus className="size-4" />}>
              New queue
            </LinkButton>
          )
        }
      />

      <section aria-label="Right now" className="rounded-panel border border-line bg-surface">
        <dl className="grid grid-cols-2 divide-line sm:grid-cols-4 sm:divide-x [&>div]:px-4 [&>div]:py-4 max-sm:[&>div:nth-child(-n+2)]:border-b max-sm:[&>div:nth-child(odd)]:border-r max-sm:[&>div]:border-line">
          <div>
            <dt className="text-[12px] font-medium text-ink-3">Waiting now</dt>
            <dd className="mt-1 font-mono text-2xl font-medium tabular">{queues.isPending ? <Skeleton className="h-7 w-10" /> : waiting}</dd>
          </div>
          <div>
            <dt className="text-[12px] font-medium text-ink-3">At counters</dt>
            <dd className="mt-1 font-mono text-2xl font-medium tabular">
              {queues.isPending ? <Skeleton className="h-7 w-10" /> : (
                <>
                  {serving}
                  <span className="text-base text-ink-3">/{counters}</span>
                </>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-[12px] font-medium text-ink-3">Completed today</dt>
            <dd className="mt-1 font-mono text-2xl font-medium tabular">{t ? t.completed : <Skeleton className="h-7 w-10" />}</dd>
          </div>
          <div>
            <dt className="text-[12px] font-medium text-ink-3">Avg. wait today</dt>
            <dd className="mt-1 font-mono text-2xl font-medium tabular">{t ? formatDuration(t.avg_wait_seconds) : <Skeleton className="h-7 w-16" />}</dd>
          </div>
        </dl>
      </section>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Panel
          title="Live queues"
          actions={<Link to="/app/queues" className="text-[13px] text-ink-2 hover:text-ink">Manage</Link>}
        >
          {queues.isPending ? (
            <SkeletonRows rows={3} />
          ) : queues.isError ? (
            <ErrorState error={queues.error} onRetry={() => queues.refetch()} />
          ) : list.length === 0 ? (
            <EmptyState
              title="No queues yet"
              body="Create a queue to get a public link and QR code customers can use to join."
              action={canManage(session?.role ?? null) && <LinkButton to="/app/queues?new=1" variant="primary" size="sm">Create a queue</LinkButton>}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full sm:min-w-[560px] text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-[12px] text-ink-3">
                    <th className="px-4 py-2 font-medium">Queue</th>
                    <th className="px-4 py-2 text-right font-medium">Waiting</th>
                    <th className="px-4 py-2 text-right font-medium max-sm:hidden">Counters busy</th>
                    <th className="px-4 py-2 text-right font-medium"><span className="max-sm:hidden">Wait if joining now</span><span className="sm:hidden">Wait</span></th>
                    <th className="w-10 px-2 py-2"><span className="sr-only">Open</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {list.map((q) => {
                    const active = q.counters.filter((c) => c.is_active)
                    return (
                      <tr key={q.id} className="group hover:bg-subtle/60">
                        <td className="px-4 py-3">
                          <Link to={`/app/queues/${q.id}`} className="font-medium hover:underline">{q.name}</Link>
                          <div className="mt-0.5"><QueueStatusLabel status={q.status} /></div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular">{q.stats?.waiting ?? 0}</td>
                        <td className="px-4 py-3 text-right font-mono tabular text-ink-2 max-sm:hidden">
                          {active.filter((c) => c.current_token).length}/{active.length}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-mono tabular text-ink-2">
                          {q.status === 'open' ? formatDuration(q.stats?.estimated_wait_seconds) : '—'}
                        </td>
                        <td className="px-2 py-3 text-right">
                          <Link to={`/app/queues/${q.id}`} className="inline-flex rounded p-1.5 text-ink-3 group-hover:text-ink" aria-label={`Open ${q.name} control room`}>
                            <ArrowUpRight className="size-4" />
                          </Link>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel title="Activity" bodyClassName="max-h-[420px] overflow-y-auto">
          {activity.isPending ? (
            <SkeletonRows rows={6} />
          ) : activity.isError ? (
            <ErrorState error={activity.error} onRetry={() => activity.refetch()} />
          ) : activity.data.length === 0 ? (
            <EmptyState title="Nothing yet today" body="Joins, calls and completions will appear here as they happen." />
          ) : (
            <ol className="divide-y divide-line">
              {activity.data.map((a) => (
                <li key={a.id} className="flex items-baseline gap-3 px-4 py-2.5 text-[13px]">
                  <span className="w-12 shrink-0 font-mono font-medium tabular">{a.code}</span>
                  <span className="min-w-0 flex-1 text-ink-2">
                    {activityText(a)}
                    <span className="block truncate text-[12px] text-ink-3">{a.queue_name}</span>
                  </span>
                  <time className="shrink-0 text-[12px] text-ink-3" dateTime={a.created_at}>{relativeTime(a.created_at, now)}</time>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>

      <Panel title="Arrivals today" className="mt-6" bodyClassName="px-4 pb-4 pt-3">
        {today.isPending ? (
          <Skeleton className="h-[200px] w-full" />
        ) : today.isError ? (
          <ErrorState error={today.error} onRetry={() => today.refetch()} />
        ) : (
          <BarChart
            caption="Customers joining per hour today"
            data={span.map((h) => ({
              key: String(h.hour),
              label: hourLabel(h.hour),
              value: h.joined,
              highlight: h.joined === peak && peak > 0,
              readout: (
                <>
                  <span className="font-medium text-ink">{hourLabel(h.hour)}</span> · {h.joined} joined · avg wait {formatDuration(h.avg_wait_seconds)}
                </>
              ),
            }))}
            summary={
              t && t.joined > 0 ? (
                <>
                  <span className="font-medium text-ink">{t.joined}</span> customers joined today
                  {t.peak_hour != null && <> · busiest at {hourLabel(t.peak_hour)}</>}
                </>
              ) : (
                'No arrivals yet today'
              )
            }
            labelEvery={span.length > 14 ? 2 : 1}
          />
        )}
      </Panel>
    </>
  )
}
