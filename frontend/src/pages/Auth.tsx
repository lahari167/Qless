import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { Logo } from '../components/AppShell'
import { Alert, Button, Field, FullPageSpinner, Input } from '../components/ui'
import { api, ApiError } from '../lib/api'
import { useDocumentTitle } from '../lib/hooks'
import { useSession } from '../lib/session'
import type { Session } from '../lib/types'

function AuthLayout({ title, subtitle, children, footer }: { title: string; subtitle: ReactNode; children: ReactNode; footer: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <main className="flex flex-1 items-center justify-center px-5 py-10">
        <div className="w-full max-w-[400px]">
          <div className="overflow-visible rounded-[14px] border border-line-strong bg-surface">
            <div className="px-6 pb-5 pt-6">
              <Link to="/" aria-label="QueueLess home">
                <Logo />
              </Link>
              <h1 className="mt-5 text-xl font-semibold tracking-[-0.01em]">{title}</h1>
              <p className="mt-1 text-[13px] text-ink-2">{subtitle}</p>
            </div>
            <div className="perforation px-6 py-6">{children}</div>
          </div>
          <p className="mt-6 text-center text-[13px] text-ink-2">{footer}</p>
        </div>
      </main>
    </div>
  )
}

function useAfterAuth() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()
  return (s: Session) => {
    qc.setQueryData(['session'], s)
    const from = (location.state as { from?: string } | null)?.from
    navigate(s.organization ? from ?? '/app' : '/onboarding', { replace: true })
  }
}

export function DemoButton({ size = 'md', className }: { size?: 'md' | 'lg'; className?: string }) {
  const done = useAfterAuth()
  const demo = useMutation({ mutationFn: () => api<Session>('/auth/demo', { method: 'POST' }), onSuccess: done })
  return (
    <>
      <Button size={size} className={className} loading={demo.isPending} onClick={() => demo.mutate()}>
        Explore the live demo
      </Button>
      {demo.isError && (
        <p role="alert" className="mt-2 text-[13px] text-danger">
          {(demo.error as Error).message}
        </p>
      )}
    </>
  )
}

export function Login() {
  useDocumentTitle('Sign in')
  const session = useSession()
  const done = useAfterAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const login = useMutation({
    mutationFn: () => api<Session>('/auth/login', { method: 'POST', body: { email, password } }),
    onSuccess: done,
  })

  if (session.isPending) return <FullPageSpinner label="Checking your session" />
  if (session.data) return <Navigate to={session.data.organization ? '/app' : '/onboarding'} replace />

  const submit = (e: FormEvent) => {
    e.preventDefault()
    login.mutate()
  }
  const fields = login.error instanceof ApiError ? login.error.fieldErrors() : {}

  return (
    <AuthLayout
      title="Sign in to QueueLess"
      subtitle="Staff access for your organization's queues."
      footer={
        <>
          New here? <Link to="/register" className="font-medium text-ink underline">Create an account</Link>
        </>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {login.isError && !Object.keys(fields).length && <Alert>{(login.error as Error).message}</Alert>}
        <Field label="Work email" error={fields.email}>
          {(id, d) => <Input id={id} aria-describedby={d} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} invalid={!!fields.email} />}
        </Field>
        <Field label="Password" error={fields.password}>
          {(id, d) => <Input id={id} aria-describedby={d} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={login.isPending} className="mt-1">
          Sign in
        </Button>
      </form>
      <div className="my-6 flex items-center gap-3 text-[12px] text-ink-3">
        <span className="h-px flex-1 bg-line" />
        or
        <span className="h-px flex-1 bg-line" />
      </div>
      <DemoButton className="w-full" />
    </AuthLayout>
  )
}

export function Register() {
  useDocumentTitle('Create account')
  const session = useSession()
  const done = useAfterAuth()
  const [form, setForm] = useState({ full_name: '', email: '', password: '' })
  const reg = useMutation({
    mutationFn: () => api<Session>('/auth/register', { method: 'POST', body: form }),
    onSuccess: done,
  })
  if (session.data) return <Navigate to={session.data.organization ? '/app' : '/onboarding'} replace />
  const fields = reg.error instanceof ApiError ? reg.error.fieldErrors() : {}
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value })

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Set up your organization's first queue in about two minutes."
      footer={
        <>
          Already have an account? <Link to="/login" className="font-medium text-ink underline">Sign in</Link>
        </>
      }
    >
      <form onSubmit={(e) => { e.preventDefault(); reg.mutate() }} className="flex flex-col gap-4" noValidate>
        {reg.isError && !Object.keys(fields).length && <Alert>{(reg.error as Error).message}</Alert>}
        <Field label="Your name" error={fields.full_name}>
          {(id, d) => <Input id={id} aria-describedby={d} autoComplete="name" value={form.full_name} onChange={set('full_name')} invalid={!!fields.full_name} />}
        </Field>
        <Field label="Work email" error={fields.email}>
          {(id, d) => <Input id={id} aria-describedby={d} type="email" autoComplete="email" value={form.email} onChange={set('email')} invalid={!!fields.email} />}
        </Field>
        <Field label="Password" hint="At least 10 characters." error={fields.password}>
          {(id, d) => <Input id={id} aria-describedby={d} type="password" autoComplete="new-password" value={form.password} onChange={set('password')} invalid={!!fields.password} />}
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={reg.isPending} className="mt-1" icon={<ArrowRight className="size-4" />}>
          Continue
        </Button>
      </form>
    </AuthLayout>
  )
}
