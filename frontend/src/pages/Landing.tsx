import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Logo } from '../components/AppShell'
import { LinkButton } from '../components/ui'
import { api } from '../lib/api'
import { formatEta } from '../lib/format'
import { adaptiveInterval, useDocumentTitle } from '../lib/hooks'
import { useSession } from '../lib/session'
import type { PublicQueue } from '../lib/types'
import { DemoButton } from './Auth'

const DEMO_SLUGS = ['demo-gp', 'demo-pharmacy', 'demo-lab']

function LiveDemoBoard() {
  const boards = useQuery({
    queryKey: ['landing-demo'],
    queryFn: async () => {
      const out = await Promise.allSettled(DEMO_SLUGS.map((s) => api<PublicQueue>(`/public/queues/${s}`)))
      return out.flatMap((r, i) => (r.status === 'fulfilled' ? [{ slug: DEMO_SLUGS[i]!, q: r.value }] : []))
    },
    refetchInterval: adaptiveInterval(15_000),
  })
  if (!boards.data?.length) return null
  return (
    <div className="rounded-panel border border-line bg-surface">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <p className="text-[13px] font-medium">{boards.data[0]!.q.organization_name}</p>
        <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-3">
          <span className="size-1.5 animate-live rounded-full bg-accent" aria-hidden />
          Live demo data
        </span>
      </div>
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-line text-[12px] text-ink-3">
            <th className="px-4 py-2 font-medium">Queue</th>
            <th className="px-2 py-2 font-medium">Serving</th>
            <th className="px-2 py-2 text-right font-medium">Waiting</th>
            <th className="px-4 py-2 text-right font-medium">Wait</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {boards.data.map(({ slug, q }) => (
            <tr key={slug}>
              <td className="px-4 py-3">
                <Link to={`/q/${slug}`} className="font-medium hover:underline">{q.name}</Link>
              </td>
              <td className="px-2 py-3 font-mono text-[13px] tabular text-ink-2">
                {q.now_serving.length ? q.now_serving.map((n) => n.code).join(' ') : '—'}
              </td>
              <td className="px-2 py-3 text-right font-mono tabular">{q.waiting}</td>
              <td className="px-4 py-3 text-right text-[13px] text-ink-2">{q.status === 'open' ? formatEta(q.estimated_wait_seconds).replace('About ', '~') : 'Paused'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t border-line px-4 py-2.5 text-[12px] text-ink-3">Open a queue to take a real token on your phone, then call it from the demo control room.</p>
    </div>
  )
}

const STEPS = [
  { title: 'Put up a QR code', body: 'Each queue gets a public link and a printable poster. Pause it, close it, or cap its length any time.' },
  { title: 'Customers wait anywhere', body: 'They scan, get a token, and watch their position and estimated wait update live. No app, no account.' },
  { title: 'Call the next token', body: 'Every counter calls in one tap. Two desks pressing at the same moment always get two different people.' },
]

export default function Landing() {
  useDocumentTitle('')
  const { data: session } = useSession()
  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex h-16 max-w-[1120px] items-center justify-between px-5 sm:px-8">
        <Logo />
        <nav className="flex items-center gap-1" aria-label="Account">
          {session ? (
            <LinkButton to={session.organization ? '/app' : '/onboarding'} size="sm" variant="primary">Open dashboard</LinkButton>
          ) : (
            <>
              <LinkButton to="/login" size="sm" variant="ghost">Sign in</LinkButton>
              <LinkButton to="/register" size="sm">Create account</LinkButton>
            </>
          )}
        </nav>
      </header>

      <main>
        <section className="mx-auto grid max-w-[1120px] gap-12 px-5 pb-20 pt-12 sm:px-8 md:pt-20 lg:grid-cols-[minmax(0,1fr)_480px] lg:items-center">
          <div>
            <h1 className="max-w-xl text-[40px] font-semibold leading-[1.08] tracking-[-0.03em] text-balance sm:text-5xl">
              Replace the waiting line with a token on their phone.
            </h1>
            <p className="mt-5 max-w-lg text-[17px] leading-7 text-ink-2">
              QueueLess runs walk-in queues for clinics, college offices and service desks. Customers join by QR code and wait wherever they like. Your staff see who's next and call them in one tap.
            </p>
            <div className="mt-8 flex flex-wrap items-start gap-3">
              <div><DemoButton size="lg" /></div>
              <LinkButton to="/register" size="lg" variant="primary">Set up your queue</LinkButton>
            </div>
            <p className="mt-3 text-[13px] text-ink-3">The demo opens a seeded clinic with 30 days of history. No sign-up.</p>
          </div>
          <LiveDemoBoard />
        </section>

        <section className="border-t border-line bg-surface">
          <div className="mx-auto max-w-[1120px] px-5 py-16 sm:px-8">
            <h2 className="text-xl font-semibold tracking-[-0.01em]">How it works</h2>
            <ol className="mt-8 grid gap-10 md:grid-cols-3">
              {STEPS.map((s) => (
                <li key={s.title} className="border-t border-ink pt-4">
                  <h3 className="font-semibold">{s.title}</h3>
                  <p className="mt-2 text-[15px] leading-6 text-ink-2">{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="mx-auto max-w-[1120px] px-5 py-16 sm:px-8">
          <div className="grid gap-10 md:grid-cols-[320px_minmax(0,1fr)]">
            <h2 className="text-xl font-semibold tracking-[-0.01em]">Built for a busy front desk</h2>
            <dl className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
              {[
                ['Honest wait times', 'Estimates come from your own recent service durations and how many counters are open, recalculated on every update.'],
                ['Never called twice', 'Counter assignment is locked in the database, so parallel desks cannot pick the same customer.'],
                ['Works on anything', 'A phone at the desk, a tablet on the counter, or a laptop. Keyboard shortcuts for fast operators.'],
                ['Know your peaks', 'See arrivals by hour, average and 90th-percentile waits, and throughput per counter.'],
              ].map(([t, b]) => (
                <div key={t}>
                  <dt className="font-semibold">{t}</dt>
                  <dd className="mt-1.5 text-[15px] leading-6 text-ink-2">{b}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-4 px-5 py-6 text-[13px] text-ink-3 sm:px-8">
          <Logo className="text-[13px] [&>svg]:size-5" />
          <span>
            <a href="/api/docs" className="hover:text-ink">API documentation</a>
          </span>
        </div>
      </footer>
    </div>
  )
}
