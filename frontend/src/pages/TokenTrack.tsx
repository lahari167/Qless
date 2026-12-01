import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import clsx from 'clsx'
import { BellRing } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { Alert, Button, Dialog, ErrorState, Skeleton } from '../components/ui'
import { api, ApiError } from '../lib/api'
import { formatEta, relativeTime, timeOfDay } from '../lib/format'
import { adaptiveInterval, useNow } from '../lib/hooks'
import { tokenStore } from '../lib/tokenStore'
import type { PublicToken } from '../lib/types'
import { PublicFrame } from './PublicJoin'

function useTurnAlert(token: PublicToken | undefined) {
  const prev = useRef<string | null>(null)
  useEffect(() => {
    if (!token) return
    const state = token.status === 'called' ? 'called' : token.approaching ? 'approaching' : token.status
    if (prev.current && prev.current !== state && (state === 'called' || state === 'approaching')) {
      try {
        navigator.vibrate?.(state === 'called' ? [300, 120, 300, 120, 300] : [200])
      } catch {
        /* unsupported */
      }
    }
    prev.current = state
  }, [token])

  // Blink the tab title while called so a backgrounded tab still gets attention.
  useEffect(() => {
    const base = token ? `${token.code} · ${token.queue_name}` : 'Your token'
    if (token?.status !== 'called') {
      document.title = base
      return
    }
    let on = true
    const id = window.setInterval(() => {
      document.title = on ? `● Your turn — ${token.counter_name ?? 'counter'}` : base
      on = !on
    }, 1000)
    return () => {
      window.clearInterval(id)
      document.title = base
    }
  }, [token?.status, token?.code, token?.counter_name, token?.queue_name])
}

export default function TokenTrack() {
  const { tokenId = '' } = useParams()
  const { hash } = useLocation()
  const qc = useQueryClient()
  const now = useNow(5_000)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const secret = hash.slice(1) || tokenStore.byId(tokenId)?.secret || ''

  const token = useQuery({
    queryKey: ['public-token', tokenId],
    queryFn: () => api<PublicToken>(`/public/tokens/${tokenId}`, { headers: { 'X-Token-Secret': secret } }),
    enabled: !!secret,
    refetchInterval: adaptiveInterval<PublicToken>(7_000, { hiddenMs: 15_000, serverHint: (d) => d?.poll_after_ms }),
  })
  useTurnAlert(token.data)

  useEffect(() => {
    if (token.data && secret) tokenStore.save({ id: token.data.id, secret, slug: token.data.queue_slug, code: token.data.code })
  }, [token.data, secret])

  const cancel = useMutation({
    mutationFn: () => api<PublicToken>(`/public/tokens/${tokenId}/cancel`, { method: 'POST', headers: { 'X-Token-Secret': secret } }),
    onSuccess: (t) => {
      qc.setQueryData(['public-token', tokenId], t)
      setConfirmCancel(false)
    },
  })

  if (!secret || (token.error instanceof ApiError && token.error.status === 404)) {
    return (
      <PublicFrame>
        <h1 className="text-xl font-semibold">We can't show this token</h1>
        <p className="mt-2 text-[15px] leading-6 text-ink-2">
          The link is incomplete or has expired. Open the full link you received when you joined, or ask the front desk for your number.
        </p>
      </PublicFrame>
    )
  }

  const t = token.data
  if (!t) {
    return (
      <PublicFrame>
        {token.isError ? (
          <ErrorState error={token.error} onRetry={() => token.refetch()} />
        ) : (
          <div aria-busy>
            <Skeleton className="h-4 w-32" />
            <Skeleton className="mt-4 h-40 w-full" />
            <Skeleton className="mt-6 h-16 w-full" />
          </div>
        )}
      </PublicFrame>
    )
  }

  const active = t.status === 'waiting' || t.status === 'called'
  const panelTone =
    t.status === 'called'
      ? 'border-accent bg-accent-wash'
      : t.status === 'serving'
        ? 'border-accent-line bg-surface'
        : t.approaching
          ? 'border-warn/30 bg-warn-wash'
          : 'border-line bg-surface'

  const headline = (() => {
    switch (t.status) {
      case 'waiting':
        return t.approaching ? 'Almost your turn' : 'You’re in the queue'
      case 'called':
        return `Please go to ${t.counter_name ?? 'the counter'}`
      case 'serving':
        return `Being served at ${t.counter_name ?? 'the counter'}`
      case 'completed':
        return 'All done — thank you'
      case 'skipped':
        return 'You missed your call'
      case 'cancelled':
        return t.cancel_reason === 'queue_closed' ? 'The queue closed' : 'Token cancelled'
    }
  })()

  const subline = (() => {
    switch (t.status) {
      case 'waiting':
        return t.approaching ? 'Head back to the waiting area so you’re ready when called.' : 'You can wait anywhere. This page updates by itself.'
      case 'called':
        return 'It’s your turn now.'
      case 'serving':
        return `Started ${timeOfDay(t.called_at)}.`
      case 'completed':
        return `Finished ${t.finished_at ? timeOfDay(t.finished_at) : ''}.`
      case 'skipped':
        return 'Please speak to the front desk — they can put you back in line.'
      case 'cancelled':
        return t.cancel_reason === 'customer' ? 'You cancelled this token.' : t.cancel_reason === 'queue_closed' ? 'Your token was cancelled when the queue closed for the day.' : 'Staff cancelled this token.'
    }
  })()

  return (
    <PublicFrame org={t.organization_name}>
      <p className="text-[13px] text-ink-3">{t.queue_name}</p>

      <section
        aria-live="assertive"
        aria-atomic="true"
        className={clsx('mt-3 rounded-[14px] border px-5 py-6 transition-colors duration-300', panelTone)}
      >
        <div key={t.status} className={clsx(t.status === 'called' && 'animate-called')}>
          <div className="flex items-start justify-between gap-3">
            <p className="text-[13px] font-medium text-ink-2">Your token</p>
            {t.status === 'called' && <BellRing className="size-5 text-accent" aria-hidden />}
          </div>
          <p className="mt-1 font-mono text-[64px] font-semibold leading-none tracking-[-0.03em] tabular">{t.code}</p>
          <div className="perforation -mx-5 mt-5" aria-hidden />
          <h1 className={clsx('mt-5 text-xl font-semibold tracking-[-0.01em]', t.status === 'called' && 'text-accent-ink')}>{headline}</h1>
          <p className="mt-1 text-[15px] leading-6 text-ink-2">{subline}</p>
        </div>
      </section>

      {t.status === 'waiting' && (
        <dl className="mt-5 grid grid-cols-2 gap-4 border-b border-line pb-5">
          <div>
            <dt className="text-[12px] font-medium text-ink-3">Position</dt>
            <dd className="mt-1 font-mono text-3xl font-medium tabular">{t.position}</dd>
            <dd className="text-[12px] text-ink-3">{t.ahead === 0 ? 'You’re next' : `${t.ahead} ahead of you`}</dd>
          </div>
          <div>
            <dt className="text-[12px] font-medium text-ink-3">Estimated wait</dt>
            <dd className="mt-1 text-lg font-medium leading-9">{formatEta(t.estimated_wait_seconds)}</dd>
            <dd className="text-[12px] text-ink-3">based on recent service times</dd>
          </div>
        </dl>
      )}

      {t.queue_status === 'paused' && t.status === 'waiting' && (
        <div className="mt-4"><Alert tone="warn">The queue is paused for new joins. Your place is kept.</Alert></div>
      )}

      {(t.status === 'waiting' || t.status === 'called' || t.status === 'serving') && (
        <div className="mt-5">
          <h2 className="text-[13px] font-medium text-ink-3">Now serving</h2>
          {t.now_serving.length === 0 ? (
            <p className="mt-1 text-[15px] text-ink-2">Counters are getting ready.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line">
              {t.now_serving.map((n) => (
                <li key={n.code} className="flex items-baseline justify-between py-2">
                  <span className={clsx('font-mono text-lg font-medium tabular', n.code === t.code && 'text-accent')}>{n.code}</span>
                  <span className="text-[13px] text-ink-2">{n.counter_name}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="mt-6 flex items-center justify-between gap-3 text-[12px] text-ink-3">
        <span aria-live="off">
          {token.isRefetchError ? <span className="text-warn">Reconnecting…</span> : <>Updated {relativeTime(new Date(token.dataUpdatedAt).toISOString(), now)}</>}
        </span>
        <span>Joined {timeOfDay(t.created_at)}</span>
      </div>

      {active && (
        <Button variant="danger-ghost" className="mt-8 w-full" onClick={() => setConfirmCancel(true)}>
          Leave the queue
        </Button>
      )}
      {!active && t.status !== 'serving' && (
        <Link to={`/q/${t.queue_slug}`} className="mt-8 block text-center text-[13px] font-medium underline" onClick={() => tokenStore.remove(t.id)}>
          Join this queue again
        </Link>
      )}

      <Dialog
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        title="Leave the queue?"
        footer={
          <>
            <Button onClick={() => setConfirmCancel(false)}>Stay in line</Button>
            <Button variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate()}>
              Leave queue
            </Button>
          </>
        }
      >
        {cancel.isError && <div className="mb-3"><Alert>{(cancel.error as Error).message}</Alert></div>}
        <p className="text-[15px] text-ink-2">Your token {t.code} will be cancelled and you’ll lose your place.</p>
      </Dialog>
    </PublicFrame>
  )
}
