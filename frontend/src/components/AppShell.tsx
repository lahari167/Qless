import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { BarChart3, LayoutGrid, ListOrdered, LogOut, Menu, Settings, X } from 'lucide-react'
import { Suspense, useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { api } from '../lib/api'
import { initials } from '../lib/format'
import { adaptiveInterval } from '../lib/hooks'
import { useSession, useSignOut } from '../lib/session'
import type { QueueT } from '../lib/types'
import { OfflineBanner, Spinner } from './ui'

export function Logo({ className }: { className?: string }) {
  return (
    <span className={clsx('inline-flex items-center gap-2 font-semibold tracking-[-0.02em] text-ink', className)}>
      <svg viewBox="0 0 32 32" className="size-6" aria-hidden>
        <rect width="32" height="32" rx="7" fill="#111" />
        <rect x="8" y="9" width="16" height="3" rx="1.5" fill="#fff" />
        <rect x="8" y="14.5" width="11" height="3" rx="1.5" fill="#fff" opacity=".7" />
        <rect x="8" y="20" width="6" height="3" rx="1.5" fill="#2DD4BF" />
      </svg>
      QueueLess
    </span>
  )
}

const NAV = [
  { to: '/app', label: 'Overview', icon: LayoutGrid, end: true },
  { to: '/app/queues', label: 'Queues', icon: ListOrdered, end: false },
  { to: '/app/analytics', label: 'Analytics', icon: BarChart3, end: false },
  { to: '/app/settings', label: 'Settings', icon: Settings, end: false },
]

function navCls({ isActive }: { isActive: boolean }) {
  return clsx(
    'flex h-8 items-center gap-2.5 rounded-control px-2.5 text-[13px] font-medium transition-colors',
    isActive ? 'border border-line bg-surface text-ink' : 'border border-transparent text-ink-2 hover:bg-subtle hover:text-ink',
  )
}

export function useQueues() {
  return useQuery({
    queryKey: ['queues'],
    queryFn: () => api<QueueT[]>('/queues'),
    refetchInterval: adaptiveInterval(10_000),
  })
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { data: session } = useSession()
  const signOut = useSignOut()
  const queues = useQueues()

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center px-4">
        <Link to="/app" onClick={onNavigate} aria-label="QueueLess overview">
          <Logo />
        </Link>
      </div>
      <nav className="flex flex-col gap-0.5 px-3" aria-label="Main">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className={navCls} onClick={onNavigate}>
            <Icon className="size-4 text-ink-3" aria-hidden />
            {label}
          </NavLink>
        ))}
      </nav>

      <div className="mt-6 px-3">
        <p className="px-2.5 pb-1.5 text-[12px] font-medium text-ink-3">Control rooms</p>
        <ul className="flex flex-col gap-0.5">
          {queues.data?.map((q) => (
            <li key={q.id}>
              <NavLink to={`/app/queues/${q.id}`} className={navCls} onClick={onNavigate}>
                <span
                  className={clsx(
                    'size-1.5 shrink-0 rounded-full',
                    q.status === 'open' ? 'bg-accent' : q.status === 'paused' ? 'bg-warn' : 'bg-line-strong',
                  )}
                  aria-hidden
                />
                <span className="truncate">{q.name}</span>
                {q.stats && q.stats.waiting > 0 && (
                  <span className="ml-auto font-mono text-[12px] tabular text-ink-3" aria-label={`${q.stats.waiting} waiting`}>
                    {q.stats.waiting}
                  </span>
                )}
              </NavLink>
            </li>
          ))}
          {queues.data?.length === 0 && <li className="px-2.5 text-[13px] text-ink-3">No queues yet</li>}
        </ul>
      </div>

      <div className="mt-auto border-t border-line p-3">
        <div className="flex items-center gap-2.5 px-1">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-subtle text-[11px] font-semibold text-ink-2" aria-hidden>
            {initials(session?.user.full_name ?? '?')}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium">{session?.user.full_name}</p>
            <p className="truncate text-[12px] text-ink-3">{session?.organization?.name}</p>
          </div>
          <button
            type="button"
            onClick={() => signOut.mutate()}
            className="rounded p-1.5 text-ink-3 hover:bg-subtle hover:text-ink"
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut className="size-4" />
          </button>
        </div>
      </div>
    </div>
  )
}

export function AppShell({ children }: { children?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const location = useLocation()
  const { data: session } = useSession()
  useEffect(() => setOpen(false), [location.pathname])

  return (
    <div className="min-h-dvh">
      <OfflineBanner />
      {session?.organization?.is_demo && (
        <div className="border-b border-line bg-surface px-4 py-1.5 text-center text-[12px] text-ink-2 lg:pl-[232px]">
          Demo workspace — Northside Family Clinic. Everything here is live and shared; it is reset from the seed script.
        </div>
      )}
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-[232px] border-r border-line bg-canvas lg:block">
        <SidebarContent />
      </aside>

      {/* Mobile top bar */}
      <div className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-line bg-canvas/95 px-4 lg:hidden">
        <Link to="/app" aria-label="QueueLess overview">
          <Logo />
        </Link>
        <button type="button" onClick={() => setOpen(true)} className="-mr-2 rounded p-2 text-ink-2 hover:bg-subtle" aria-label="Open menu" aria-expanded={open}>
          <Menu className="size-5" />
        </button>
      </div>
      {open && (
        <div className="fixed inset-0 z-30 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-ink/30" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-[264px] border-r border-line bg-canvas shadow-overlay">
            <button type="button" onClick={() => setOpen(false)} className="absolute right-2 top-3 rounded p-2 text-ink-2 hover:bg-subtle" aria-label="Close menu">
              <X className="size-4" />
            </button>
            <SidebarContent onNavigate={() => setOpen(false)} />
          </div>
        </div>
      )}

      <main className="lg:pl-[232px]">
        <div className="mx-auto max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children ?? (
            <Suspense fallback={<div className="flex h-40 items-center justify-center"><Spinner /></div>}>
              <Outlet />
            </Suspense>
          )}</div>
      </main>
    </div>
  )
}
