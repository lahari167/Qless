import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Logo } from '../components/AppShell'
import { Alert, Button, ErrorState, Field, Input, OfflineBanner, Skeleton } from '../components/ui'
import { api, ApiError } from '../lib/api'
import { formatEta, newIdempotencyKey } from '../lib/format'
import { adaptiveInterval, useDocumentTitle } from '../lib/hooks'
import { joinKey, tokenStore } from '../lib/tokenStore'
import type { JoinResult, PublicQueue } from '../lib/types'

export function PublicFrame({ children, org }: { children: React.ReactNode; org?: string }) {
  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <OfflineBanner />
      <header className="flex h-12 items-center justify-between border-b border-line px-4">
        <span className="truncate text-[13px] font-medium text-ink-2">{org}</span>
      </header>
      <main className="mx-auto w-full max-w-[440px] flex-1 px-4 pb-10 pt-6">{children}</main>
      <footer className="flex justify-center pb-6">
        <Link to="/" className="opacity-70 transition-opacity hover:opacity-100" aria-label="Powered by QueueLess">
          <Logo className="text-[12px] [&>svg]:size-4" />
        </Link>
      </footer>
    </div>
  )
}

export default function PublicJoin() {
  const { slug = '' } = useParams()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const existing = tokenStore.bySlug(slug)

  const queue = useQuery({
    queryKey: ['public-queue', slug],
    queryFn: () => api<PublicQueue>(`/public/queues/${slug}`),
    refetchInterval: adaptiveInterval(10_000),
  })
  useDocumentTitle(queue.data ? `Join ${queue.data.name}` : 'Join queue')

  const join = useMutation({
    mutationFn: () =>
      api<JoinResult>(`/public/queues/${slug}/join`, {
        method: 'POST',
        body: { customer_name: name.trim() || null, idempotency_key: joinKey.get(slug, newIdempotencyKey) },
      }),
    onSuccess: (r) => {
      tokenStore.save({ id: r.token.id, secret: r.secret, slug, code: r.token.code })
      joinKey.clear(slug)
      navigate(`/t/${r.token.id}#${r.secret}`, { replace: false })
    },
    onError: (e) => {
      // A definitive refusal means the next attempt is a new request, not a retry.
      if (e instanceof ApiError && e.status !== 0 && e.status !== 429) joinKey.clear(slug)
    },
  })

  if (queue.isError && queue.error instanceof ApiError && queue.error.status === 404) {
    return (
      <PublicFrame>
        <h1 className="text-xl font-semibold">Queue not found</h1>
        <p className="mt-2 text-[15px] text-ink-2">This link doesn't match an active queue. Please ask the front desk for the current QR code.</p>
      </PublicFrame>
    )
  }

  const q = queue.data
  return (
    <PublicFrame org={q?.organization_name}>
      {queue.isPending ? (
        <div aria-busy>
          <Skeleton className="h-7 w-2/3" />
          <Skeleton className="mt-3 h-4 w-full" />
          <Skeleton className="mt-8 h-24 w-full" />
        </div>
      ) : queue.isError ? (
        <ErrorState error={queue.error} onRetry={() => queue.refetch()} />
      ) : (
        <>
          <h1 className="text-2xl font-semibold tracking-[-0.015em] text-balance">{q!.name}</h1>
          {q!.description && <p className="mt-2 text-[15px] leading-6 text-ink-2">{q!.description}</p>}

          <dl className="mt-6 grid grid-cols-2 border-y border-line py-4">
            <div>
              <dt className="text-[12px] font-medium text-ink-3">People waiting</dt>
              <dd className="mt-1 font-mono text-3xl font-medium tabular">{q!.waiting}</dd>
            </div>
            <div>
              <dt className="text-[12px] font-medium text-ink-3">Expected wait</dt>
              <dd className="mt-1 text-lg font-medium leading-9">{q!.status === 'open' ? formatEta(q!.estimated_wait_seconds) : '—'}</dd>
            </div>
          </dl>
          {q!.now_serving.length > 0 && (
            <p className="mt-3 text-[13px] text-ink-2">
              Now serving{' '}
              {q!.now_serving.map((n, i) => (
                <span key={n.code}>
                  {i > 0 && ', '}
                  <span className="font-mono font-medium text-ink">{n.code}</span>
                </span>
              ))}
            </p>
          )}

          {existing && (
            <div className="mt-6">
              <Alert tone="accent">
                You already have token <span className="font-mono font-medium">{existing.code}</span> for this queue.{' '}
                <Link to={`/t/${existing.id}#${existing.secret}`} className="font-medium underline">View it</Link>
              </Alert>
            </div>
          )}

          {q!.accepting ? (
            <form className="mt-8 flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); join.mutate() }}>
              {join.isError && <Alert>{(join.error as Error).message}</Alert>}
              <Field label="Your name" optional hint="Helps staff greet you. You can leave it blank.">
                {(id, d) => <Input id={id} aria-describedby={d} autoComplete="given-name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className="h-12 text-base" />}
              </Field>
              <Button type="submit" variant="primary" size="xl" loading={join.isPending} icon={!join.isPending && <ArrowRight className="size-5" />} className="w-full flex-row-reverse">
                Get my token
              </Button>
              <p className="text-center text-[12px] text-ink-3">No account needed. Keep this page open, or come back with the link we'll show you.</p>
            </form>
          ) : (
            <div className="mt-8">
              <Alert tone={q!.status === 'paused' ? 'warn' : 'neutral'}>
                {q!.status === 'paused'
                  ? 'This queue is not taking new customers right now. This page will update when it reopens.'
                  : q!.status === 'closed'
                    ? 'This queue is closed for now.'
                    : 'This queue is full. Please try again in a few minutes.'}
              </Alert>
            </div>
          )}
        </>
      )}
    </PublicFrame>
  )
}
