import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { ArrowLeft, Check, Megaphone, Play, UserX } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Logo } from '../components/AppShell'
import { Alert, Button, EmptyState, ErrorState, FullPageSpinner, Kbd, LinkButton, OfflineBanner, QueueStatusLabel } from '../components/ui'
import { useQueueActions } from '../lib/actions'
import { api, ApiError } from '../lib/api'
import { formatDuration } from '../lib/format'
import { adaptiveInterval, useDocumentTitle, useNow } from '../lib/hooks'
import type { CounterDesk as Desk } from '../lib/types'

function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

export default function CounterDesk() {
  const { counterId } = useParams()
  const now = useNow(1_000)
  const desk = useQuery({
    queryKey: ['desk', counterId],
    queryFn: () => api<Desk>(`/counters/${counterId}/desk`),
    refetchInterval: adaptiveInterval(3_000),
  })
  const actions = useQueueActions(desk.data?.queue.id)
  useDocumentTitle(desk.data ? `${desk.data.counter.name} · Desk` : 'Counter desk')

  const t = desk.data?.counter.current_token ?? null
  const busy = actions.callNext.isPending || actions.transition.isPending
  const queueClosed = desk.data?.queue.status === 'closed'

  const primary = (() => {
    if (!desk.data) return null
    if (!desk.data.counter.is_active) return null
    if (!t) return { label: 'Call next', key: 'N', icon: <Megaphone className="size-5" />, run: () => actions.callNext.mutate(desk.data!.counter.id), disabled: queueClosed }
    if (t.status === 'called') return { label: 'Start service', key: 'S', icon: <Play className="size-5" />, run: () => actions.transition.mutate({ tokenId: t.id, action: 'start' }), disabled: false }
    return { label: 'Complete', key: 'C', icon: <Check className="size-5" />, run: () => actions.transition.mutate({ tokenId: t.id, action: 'complete' }), disabled: false }
  })()

  const primaryRef = useRef(primary)
  const skipRef = useRef<() => void>(() => {})
  useEffect(() => {
    primaryRef.current = primary
    skipRef.current = () => {
      if (t?.status === 'called') actions.transition.mutate({ tokenId: t.id, action: 'skip' })
    }
  })

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement).isContentEditable) return
      const p = primaryRef.current
      const k = e.key.toLowerCase()
      if (p && !p.disabled && k === p.key.toLowerCase()) {
        e.preventDefault()
        p.run()
      } else if (k === 'k') {
        e.preventDefault()
        skipRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (desk.isPending) return <FullPageSpinner label="Opening counter" />
  if (desk.isError) {
    const nf = desk.error instanceof ApiError && desk.error.status === 404
    return (
      <div className="mx-auto max-w-md pt-24">
        {nf ? (
          <EmptyState title="Counter not found" body="It may have been removed." action={<LinkButton to="/app/queues" size="sm">Back to queues</LinkButton>} />
        ) : (
          <ErrorState error={desk.error} onRetry={() => desk.refetch()} />
        )}
      </div>
    )
  }

  const { counter, queue, up_next, served_today } = desk.data
  const err = actions.callNext.error ?? actions.transition.error
  const since = t ? (t.status === 'called' ? t.called_at : t.started_at) : null
  const timer = since ? (now - new Date(since).getTime()) / 1000 : 0
  const overrun = t?.status === 'serving' && queue.stats && timer > queue.stats.avg_service_seconds * 1.5

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <OfflineBanner />
      <header className="flex h-14 items-center justify-between gap-3 border-b border-line bg-surface px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Link to={`/app/queues/${queue.id}`} className="-ml-2 rounded p-2 text-ink-3 hover:bg-subtle hover:text-ink" aria-label="Back to control room">
            <ArrowLeft className="size-4" />
          </Link>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{counter.name}</p>
            <p className="truncate text-[12px] text-ink-3">{queue.name}</p>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <QueueStatusLabel status={queue.status} className="hidden sm:inline-flex" />
          <Logo className="hidden text-[13px] md:inline-flex" />
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-5xl flex-1 gap-6 px-4 py-6 sm:px-6 md:grid-cols-[minmax(0,1fr)_280px] md:py-10">
        <section aria-label="Current customer" className="flex flex-col">
          {err && (
            <div className="mb-4">
              <Alert onDismiss={() => { actions.callNext.reset(); actions.transition.reset() }}>{(err as Error).message}</Alert>
            </div>
          )}
          {actions.callNext.data && !actions.callNext.data.token && !t && (
            <div className="mb-4"><Alert tone="neutral" onDismiss={() => actions.callNext.reset()}>Nobody is waiting right now.</Alert></div>
          )}

          <div className={clsx('flex flex-1 flex-col justify-center rounded-panel border px-6 py-10 sm:px-10', t ? 'border-line bg-surface' : 'border-dashed border-line-strong bg-transparent')}>
            {!counter.is_active ? (
              <p className="text-ink-2">This counter is switched off. An admin can turn it back on from the queue's counter settings.</p>
            ) : t ? (
              <div key={t.id} className="animate-called">
                <p className="text-[13px] font-medium text-ink-3">{t.status === 'called' ? 'Calling' : 'Now serving'}</p>
                <p className="mt-1 font-mono text-[72px] font-semibold leading-none tracking-[-0.03em] tabular sm:text-[96px]">{t.code}</p>
                <p className="mt-3 text-lg text-ink-2">{t.customer_name ?? 'No name given'}</p>
                <p className={clsx('mt-6 font-mono text-sm tabular', overrun ? 'text-warn' : 'text-ink-3')} aria-live="off">
                  {t.status === 'called' ? 'Called' : 'In service'} {clock(timer)}
                  {overrun && ' · longer than usual'}
                </p>
              </div>
            ) : (
              <div>
                <p className="text-[13px] font-medium text-ink-3">Free</p>
                <p className="mt-1 text-2xl font-semibold tracking-[-0.01em]">
                  {queueClosed ? 'Queue is closed' : up_next.length ? `${up_next[0]!.code} is next` : 'Nobody waiting'}
                </p>
                <p className="mt-2 text-[13px] text-ink-2">
                  {queueClosed ? 'Open it from the control room to call customers.' : up_next.length ? `${queue.stats?.waiting ?? up_next.length} in the queue.` : 'This screen updates automatically when someone joins.'}
                </p>
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            {primary && (
              <Button size="xl" variant="primary" className="flex-1" icon={primary.icon} loading={busy} disabled={primary.disabled} onClick={primary.run}>
                {primary.label}
                <Kbd>{primary.key}</Kbd>
              </Button>
            )}
            {t?.status === 'called' && (
              <Button size="xl" className="sm:w-48" icon={<UserX className="size-5" />} disabled={busy} onClick={() => actions.transition.mutate({ tokenId: t.id, action: 'skip' })}>
                No-show
                <Kbd>K</Kbd>
              </Button>
            )}
          </div>
        </section>

        <aside className="flex flex-col gap-6">
          <div>
            <h2 className="text-[13px] font-semibold">Up next</h2>
            {up_next.length === 0 ? (
              <p className="mt-2 text-[13px] text-ink-3">Nobody waiting.</p>
            ) : (
              <ol className="mt-2 divide-y divide-line rounded-panel border border-line bg-surface">
                {up_next.map((w) => (
                  <li key={w.id} className="flex items-baseline gap-3 px-3 py-2.5">
                    <span className="font-mono font-medium tabular">{w.code}</span>
                    <span className="min-w-0 flex-1 truncate text-[13px] text-ink-2">{w.customer_name ?? ''}</span>
                    <span className="font-mono text-[12px] tabular text-ink-3">{formatDuration((now - new Date(w.created_at).getTime()) / 1000, { short: true })}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <dl className="grid grid-cols-2 gap-4 border-t border-line pt-4">
            <div>
              <dt className="text-[12px] text-ink-3">Served here today</dt>
              <dd className="mt-0.5 font-mono text-lg font-medium tabular">{served_today}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-ink-3">Typical service</dt>
              <dd className="mt-0.5 font-mono text-lg font-medium tabular">{formatDuration(queue.stats?.avg_service_seconds)}</dd>
            </div>
          </dl>
          <p className="hidden text-[12px] text-ink-3 md:block">
            Keyboard: <Kbd>N</Kbd> call next · <Kbd>S</Kbd> start · <Kbd>C</Kbd> complete · <Kbd>K</Kbd> no-show
          </p>
        </aside>
      </main>
    </div>
  )
}
