import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { ArrowLeft, Megaphone, MonitorSmartphone, Pause, Play, Power, QrCode, Settings2, SlidersHorizontal, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CountersDialog } from '../components/CountersDialog'
import { CopyButton, QrShare } from '../components/QrShare'
import { QueueFormDialog } from '../components/QueueForm'
import {
  Alert,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LinkButton,
  Panel,
  QueueStatusLabel,
  Skeleton,
  SkeletonRows,
  TokenStatusLabel,
} from '../components/ui'
import { useQueueActions } from '../lib/actions'
import { api, ApiError } from '../lib/api'
import { formatDuration, relativeTime, timeOfDay } from '../lib/format'
import { adaptiveInterval, useDocumentTitle, useNow } from '../lib/hooks'
import { canManage, useSession } from '../lib/session'
import type { CounterT, QueueBoard, StaffToken } from '../lib/types'

function elapsed(from: string | null, now: number) {
  if (!from) return '—'
  return formatDuration((now - new Date(from).getTime()) / 1000, { short: true })
}

function CounterCard({ counter, actions, now, queueClosed, onCancel }: { counter: CounterT; actions: ReturnType<typeof useQueueActions>; now: number; queueClosed: boolean; onCancel: (t: StaffToken) => void }) {
  const t = counter.current_token
  const pendingCall = actions.callNext.isPending && actions.callNext.variables === counter.id
  const pendingTransition = (a: string) =>
    actions.transition.isPending && actions.transition.variables?.tokenId === t?.id && actions.transition.variables?.action === a

  return (
    <li className={clsx('flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center', !counter.is_active && 'opacity-60')}>
      <div className="flex min-w-0 flex-1 items-center gap-4">
        <div className="w-24 shrink-0">
          <p className="truncate text-[13px] font-medium">{counter.name}</p>
          <p className="text-[12px] text-ink-3">{!counter.is_active ? 'Off' : t ? (t.status === 'called' ? 'Calling' : 'Serving') : 'Free'}</p>
        </div>
        {t ? (
          <div className="min-w-0">
            <p className="font-mono text-xl font-semibold tracking-tight tabular">{t.code}</p>
            <p className="truncate text-[12px] text-ink-3">
              {t.customer_name ?? 'No name'} · {t.status === 'called' ? `called ${elapsed(t.called_at, now)} ago` : `${elapsed(t.started_at, now)} in service`}
            </p>
          </div>
        ) : (
          <p className="text-[13px] text-ink-3">{counter.is_active ? 'Ready for the next customer' : 'Switched off'}</p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {t && (
          <Button size="sm" variant="danger-ghost" onClick={() => onCancel(t)} aria-label={`Cancel ${t.code}`}>
            Cancel
          </Button>
        )}
        {t?.status === 'called' && (
          <>
            <Button size="sm" variant="ghost" loading={pendingTransition('skip')} onClick={() => actions.transition.mutate({ tokenId: t.id, action: 'skip' })}>
              No-show
            </Button>
            <Button size="sm" variant="primary" loading={pendingTransition('start')} onClick={() => actions.transition.mutate({ tokenId: t.id, action: 'start' })}>
              Start service
            </Button>
          </>
        )}
        {t?.status === 'serving' && (
          <Button size="sm" variant="primary" loading={pendingTransition('complete')} onClick={() => actions.transition.mutate({ tokenId: t.id, action: 'complete' })}>
            Complete
          </Button>
        )}
        {!t && counter.is_active && (
          <Button
            size="sm"
            variant="primary"
            icon={<Megaphone className="size-3.5" />}
            loading={pendingCall}
            disabled={queueClosed}
            onClick={() => actions.callNext.mutate(counter.id)}
          >
            Call next
          </Button>
        )}
        <LinkButton to={`/app/counters/${counter.id}`} size="sm" variant="ghost" aria-label={`Open ${counter.name} desk view`} title="Open desk view" icon={<MonitorSmartphone className="size-3.5" />}>
          Desk
        </LinkButton>
      </div>
    </li>
  )
}

export default function QueueControl() {
  const { queueId } = useParams()
  const { data: session } = useSession()
  const manage = canManage(session?.role ?? null)
  const now = useNow(5_000)
  const board = useQuery({
    queryKey: ['board', queueId],
    queryFn: () => api<QueueBoard>(`/queues/${queueId}/board`),
    refetchInterval: adaptiveInterval(3_000),
  })
  const actions = useQueueActions(queueId)
  useDocumentTitle(board.data ? `${board.data.queue.name} · Control room` : 'Control room')

  const [dialog, setDialog] = useState<null | 'share' | 'settings' | 'counters' | 'close' | 'walkin'>(null)
  const [cancelTarget, setCancelTarget] = useState<StaffToken | null>(null)
  const [walkName, setWalkName] = useState('')
  const [dismissed, setDismissed] = useState<unknown>(null)

  const mutationError = [actions.callNext.error, actions.transition.error, actions.setStatus.error].find(Boolean)
  const callResult = actions.callNext.data

  if (board.isPending) {
    return (
      <div aria-busy>
        <Skeleton className="h-6 w-56" />
        <Skeleton className="mt-2 h-4 w-40" />
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Panel title="Counters"><SkeletonRows rows={3} /></Panel>
          <Panel title="Waiting"><SkeletonRows rows={5} /></Panel>
        </div>
      </div>
    )
  }
  if (board.isError) {
    const notFound = board.error instanceof ApiError && board.error.status === 404
    return notFound ? (
      <EmptyState title="Queue not found" body="It may have been deleted, or it belongs to another organization." action={<LinkButton to="/app/queues" size="sm">Back to queues</LinkButton>} />
    ) : (
      <ErrorState error={board.error} onRetry={() => board.refetch()} />
    )
  }

  const { queue, waiting, recent } = board.data
  const s = queue.stats
  const closed = queue.status === 'closed'

  return (
    <>
      <header className="mb-6">
        <Link to="/app/queues" className="mb-2 inline-flex items-center gap-1 text-[13px] text-ink-3 hover:text-ink">
          <ArrowLeft className="size-3.5" aria-hidden /> Queues
        </Link>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="text-xl font-semibold tracking-[-0.01em]">{queue.name}</h1>
              <QueueStatusLabel status={queue.status} />
            </div>
            <p className="mt-1 text-[13px] text-ink-2">
              Tokens {queue.token_prefix}-001 onward · {queue.counters.filter((c) => c.is_active).length} active counters
              {board.isRefetchError && <span className="ml-2 text-warn">· Reconnecting…</span>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-control border border-line-strong bg-surface p-0.5" role="group" aria-label="Queue status">
              {queue.status !== 'open' && (
                <Button size="sm" variant="ghost" className="h-7" icon={<Play className="size-3.5" />} loading={actions.setStatus.isPending && actions.setStatus.variables === 'open'} onClick={() => actions.setStatus.mutate('open')}>
                  Open
                </Button>
              )}
              {queue.status === 'open' && (
                <Button size="sm" variant="ghost" className="h-7" icon={<Pause className="size-3.5" />} loading={actions.setStatus.isPending && actions.setStatus.variables === 'paused'} onClick={() => actions.setStatus.mutate('paused')}>
                  Pause joins
                </Button>
              )}
              {!closed && (
                <Button size="sm" variant="ghost" className="h-7 text-danger hover:text-danger" icon={<Power className="size-3.5" />} onClick={() => setDialog('close')}>
                  Close
                </Button>
              )}
            </div>
            <Button size="sm" icon={<UserPlus className="size-3.5" />} onClick={() => { setWalkName(''); actions.walkIn.reset(); setDialog('walkin') }} disabled={closed}>
              Walk-in
            </Button>
            <Button size="sm" icon={<QrCode className="size-3.5" />} onClick={() => setDialog('share')}>
              Share
            </Button>
            {manage && (
              <Button size="sm" variant="ghost" icon={<Settings2 className="size-3.5" />} onClick={() => setDialog('settings')} aria-label="Queue settings">
                Settings
              </Button>
            )}
          </div>
        </div>
      </header>

      {queue.status === 'paused' && (
        <div className="mb-4"><Alert tone="warn">Joins are paused. Customers already waiting can still be called.</Alert></div>
      )}
      {closed && (
        <div className="mb-4"><Alert tone="neutral">This queue is closed. Open it to accept customers and call tokens again.</Alert></div>
      )}
      {mutationError && mutationError !== dismissed && (
        <div className="mb-4"><Alert onDismiss={() => setDismissed(mutationError)}>{(mutationError as Error).message}</Alert></div>
      )}
      {callResult && !callResult.token && actions.callNext.isSuccess && (
        <div className="mb-4"><Alert tone="neutral" onDismiss={() => actions.callNext.reset()}>Nobody is waiting right now.</Alert></div>
      )}

      <dl className="mb-6 grid grid-cols-2 gap-x-6 gap-y-4 rounded-panel border border-line bg-surface px-4 py-4 sm:grid-cols-3 lg:grid-cols-5">
        <div>
          <dt className="text-[12px] font-medium text-ink-3">Waiting</dt>
          <dd className="mt-1 font-mono text-xl font-medium tabular">{s?.waiting ?? 0}</dd>
        </div>
        <div>
          <dt className="text-[12px] font-medium text-ink-3">Wait if joining now</dt>
          <dd className="mt-1 font-mono text-xl font-medium tabular">{queue.status === 'open' ? formatDuration(s?.estimated_wait_seconds) : '—'}</dd>
        </div>
        <div>
          <dt className="text-[12px] font-medium text-ink-3">Avg. wait today</dt>
          <dd className="mt-1 font-mono text-xl font-medium tabular">{formatDuration(s?.avg_wait_seconds_today)}</dd>
        </div>
        <div>
          <dt className="text-[12px] font-medium text-ink-3">Served today</dt>
          <dd className="mt-1 font-mono text-xl font-medium tabular">
            {s?.completed_today ?? 0}
            <span className="text-sm text-ink-3"> of {s?.joined_today ?? 0}</span>
          </dd>
        </div>
        <div>
          <dt className="text-[12px] font-medium text-ink-3">Avg. service</dt>
          <dd className="mt-1 font-mono text-xl font-medium tabular">{formatDuration(s?.avg_service_seconds)}</dd>
        </div>
      </dl>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <Panel
          title="Counters"
          actions={manage && <Button size="sm" variant="ghost" icon={<SlidersHorizontal className="size-3.5" />} onClick={() => setDialog('counters')}>Manage</Button>}
        >
          {queue.counters.length === 0 ? (
            <EmptyState title="No counters" body="Add a counter so staff can call customers." action={manage && <Button size="sm" onClick={() => setDialog('counters')}>Add counter</Button>} />
          ) : (
            <ul className="divide-y divide-line">
              {queue.counters.map((c) => (
                <CounterCard key={c.id} counter={c} actions={actions} now={now} queueClosed={closed} onCancel={setCancelTarget} />
              ))}
            </ul>
          )}
        </Panel>

        <Panel title={`Waiting · ${waiting.length}`} bodyClassName="max-h-[520px] overflow-y-auto">
          {waiting.length === 0 ? (
            <EmptyState
              title="Nobody is waiting"
              body={queue.status === 'open' ? 'New customers appear here the moment they join.' : 'Open the queue to let customers join.'}
            />
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-surface">
                <tr className="border-b border-line text-[12px] text-ink-3">
                  <th className="w-10 px-4 py-2 text-right font-medium">#</th>
                  <th className="px-2 py-2 font-medium">Token</th>
                  <th className="px-2 py-2 font-medium">Name</th>
                  <th className="px-2 py-2 text-right font-medium">Waiting</th>
                  <th className="w-20 px-4 py-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {waiting.map((t) => (
                  <tr key={t.id} className={clsx('group', t.position === 1 && 'bg-accent-wash/60')}>
                    <td className="px-4 py-2.5 text-right font-mono text-[12px] tabular text-ink-3">{t.position}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 font-mono font-medium tabular">{t.code}</td>
                    <td className="max-w-[160px] truncate px-2 py-2.5 text-ink-2">{t.customer_name ?? <span className="text-ink-3">—</span>}</td>
                    <td className="px-2 py-2.5 text-right font-mono text-[13px] tabular text-ink-2" title={`Joined ${timeOfDay(t.created_at)}`}>
                      {formatDuration((now - new Date(t.created_at).getTime()) / 1000, { short: true })}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Button size="sm" variant="danger-ghost" className="h-7 px-2 opacity-70 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => setCancelTarget(t)} aria-label={`Cancel ${t.code}`}>
                        Cancel
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </div>

      <Panel title="Recent outcomes" className="mt-6">
        {recent.length === 0 ? (
          <EmptyState title="No finished tokens yet" body="Completed, skipped and cancelled tokens show here so you can undo a mistaken no-show." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full sm:min-w-[520px] text-left text-sm">
              <tbody className="divide-y divide-line">
                {recent.map((t) => (
                  <tr key={t.id}>
                    <td className="w-24 px-4 py-2.5 font-mono font-medium tabular">{t.code}</td>
                    <td className="px-2 py-2.5"><TokenStatusLabel status={t.status} /></td>
                    <td className="px-2 py-2.5 text-ink-2 max-sm:hidden">{t.customer_name ?? '—'}</td>
                    <td className="px-2 py-2.5 text-[13px] text-ink-3">
                      {t.finished_at ? relativeTime(t.finished_at, now) : ''}
                      {t.cancel_reason === 'customer' && ' · by customer'}
                      {t.cancel_reason === 'queue_closed' && ' · queue closed'}
                    </td>
                    <td className="px-4 py-2 text-right">
                      {t.status === 'skipped' && !closed && (
                        <Button size="sm" variant="ghost" className="h-7" loading={actions.transition.isPending && actions.transition.variables?.tokenId === t.id} onClick={() => actions.transition.mutate({ tokenId: t.id, action: 'requeue' })}>
                          Return to queue
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Dialogs */}
      <Dialog open={dialog === 'share'} onClose={() => setDialog(null)} title={`Share “${queue.name}”`} size="lg">
        <QrShare slug={queue.public_slug} queueName={queue.name} orgName={session?.organization?.name} />
      </Dialog>
      <QueueFormDialog open={dialog === 'settings'} queue={queue} onClose={() => setDialog(null)} />
      {manage && <CountersDialog open={dialog === 'counters'} onClose={() => setDialog(null)} queue={queue} />}

      <Dialog
        open={dialog === 'close'}
        onClose={() => setDialog(null)}
        title="Close this queue?"
        footer={
          <>
            <Button onClick={() => setDialog(null)}>Keep open</Button>
            <Button
              variant="danger"
              loading={actions.setStatus.isPending}
              onClick={() => actions.setStatus.mutate('closed', { onSuccess: () => setDialog(null) })}
            >
              {waiting.length ? `Close and cancel ${waiting.length}` : 'Close queue'}
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-2">
          New customers won't be able to join and counters can't call anyone.
          {waiting.length > 0 && (
            <>
              {' '}
              <strong className="font-medium text-ink">{waiting.length} waiting {waiting.length === 1 ? 'customer' : 'customers'}</strong> will see their token cancelled.
            </>
          )}{' '}
          Customers currently at a counter can still be completed.
        </p>
      </Dialog>

      <Dialog
        open={!!cancelTarget}
        onClose={() => setCancelTarget(null)}
        title={`Cancel ${cancelTarget?.code ?? ''}?`}
        footer={
          <>
            <Button onClick={() => setCancelTarget(null)}>Keep</Button>
            <Button
              variant="danger"
              loading={actions.transition.isPending}
              onClick={() => cancelTarget && actions.transition.mutate({ tokenId: cancelTarget.id, action: 'cancel' }, { onSettled: () => setCancelTarget(null) })}
            >
              Cancel token
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-2">The customer will see that their token was cancelled. This can't be undone.</p>
      </Dialog>

      <Dialog open={dialog === 'walkin'} onClose={() => setDialog(null)} title="Issue a walk-in token">
        {actions.walkIn.data ? (
          <div>
            <p className="text-[13px] text-ink-2">Give the customer this number. They can also track it on their phone with the link.</p>
            <p className="my-4 font-mono text-5xl font-semibold tracking-tight">{actions.walkIn.data.token.code}</p>
            <CopyButton text={`${window.location.origin}${actions.walkIn.data.tracking_path}`} label="Copy tracking link" />
            <div className="mt-5 flex justify-end gap-2">
              <Button onClick={() => { actions.walkIn.reset(); setWalkName('') }}>Issue another</Button>
              <Button variant="primary" onClick={() => setDialog(null)}>Done</Button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); actions.walkIn.mutate(walkName) }} className="flex flex-col gap-4">
            {actions.walkIn.isError && <Alert>{(actions.walkIn.error as Error).message}</Alert>}
            <Field label="Customer name" optional>
              {(id) => <Input id={id} autoFocus maxLength={80} value={walkName} onChange={(e) => setWalkName(e.target.value)} />}
            </Field>
            <div className="flex justify-end gap-2">
              <Button onClick={() => setDialog(null)}>Cancel</Button>
              <Button type="submit" variant="primary" loading={actions.walkIn.isPending}>Issue token</Button>
            </div>
          </form>
        )}
      </Dialog>
    </>
  )
}
