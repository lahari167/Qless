import { Link } from 'react-router-dom'
import { Logo } from '../components/AppShell'
import { useDocumentTitle } from '../lib/hooks'

export default function NotFound() {
  useDocumentTitle('Page not found')
  return (
    <div className="flex min-h-dvh flex-col px-5 sm:px-8">
      <header className="flex h-14 items-center">
        <Link to="/" aria-label="QueueLess home">
          <Logo />
        </Link>
      </header>
      <main className="mx-auto mt-[15vh] max-w-sm">
        <p className="font-mono text-[13px] text-ink-3">404</p>
        <h1 className="mt-1 text-xl font-semibold">This page doesn't exist</h1>
        <p className="mt-2 text-[13px] text-ink-2">
          If you followed a queue link, ask the front desk for a fresh QR code — the queue may have been removed.
        </p>
        <Link to="/" className="mt-5 inline-block text-[13px] font-medium underline">
          Go to the home page
        </Link>
      </main>
    </div>
  )
}
