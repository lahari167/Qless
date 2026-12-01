import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { Logo } from '../components/AppShell'
import { Alert, Button, Field, Input, Select } from '../components/ui'
import { api, ApiError } from '../lib/api'
import { ORG_KIND_LABEL } from '../lib/format'
import { useDocumentTitle } from '../lib/hooks'
import { useSession, useSignOut } from '../lib/session'
import type { Organization, OrgKind, QueueT, Session } from '../lib/types'

const QUEUE_SUGGESTIONS: Record<OrgKind, { name: string; minutes: number; prefix: string }> = {
  clinic: { name: 'General consultation', minutes: 10, prefix: 'A' },
  college_office: { name: 'Admissions enquiries', minutes: 6, prefix: 'E' },
  service_centre: { name: 'Repairs drop-off', minutes: 8, prefix: 'R' },
  small_business: { name: 'Customer service', minutes: 5, prefix: 'C' },
  other: { name: 'Front desk', minutes: 5, prefix: 'A' },
}

const FIELD_LABEL: Record<string, string> = {
  name: 'Name',
  timezone: 'Time zone (step 1)',
  token_prefix: 'Token prefix',
  default_service_minutes: 'Avg. minutes',
}

function timezones(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (k: string) => string[] }
  return intl.supportedValuesOf?.('timeZone') ?? ['UTC']
}

export default function Onboarding() {
  useDocumentTitle('Set up your organization')
  const qc = useQueryClient()
  const navigate = useNavigate()
  const signOut = useSignOut()
  const tzList = useMemo(timezones, [])
  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone

  const [step, setStep] = useState<1 | 2>(1)
  const [org, setOrg] = useState({ name: '', kind: 'clinic' as OrgKind, timezone: tzList.includes(browserTz) ? browserTz : 'UTC' })
  const [queue, setQueue] = useState({ name: '', token_prefix: '', default_service_minutes: '', counters: '2' })

  const suggestion = QUEUE_SUGGESTIONS[org.kind]

  const create = useMutation({
    mutationFn: async () => {
      const o = await api<Organization>('/organization', { method: 'POST', body: org })
      const count = Math.min(Math.max(Number(queue.counters) || 1, 1), 20)
      const q = await api<QueueT>('/queues', {
        method: 'POST',
        body: {
          name: queue.name.trim() || suggestion.name,
          token_prefix: (queue.token_prefix || suggestion.prefix).toUpperCase(),
          default_service_minutes: Number(queue.default_service_minutes) || suggestion.minutes,
          counters: Array.from({ length: count }, (_, i) => `Counter ${i + 1}`),
        },
      })
      return { o, q }
    },
    onSuccess: async ({ q }) => {
      const s = await api<Session>('/auth/me')
      qc.setQueryData(['session'], s)
      navigate(`/app/queues/${q.id}`, { replace: true })
    },
  })

  // If the org was created but the queue failed, retrying should not re-create the org.
  const createQueueOnly = useMutation({
    mutationFn: async () => {
      const s = await api<Session>('/auth/me')
      qc.setQueryData(['session'], s)
      navigate('/app/queues', { replace: true })
    },
  })

  // Already onboarded (e.g. revisiting /onboarding). While the create flow is finishing, the
  // mutation navigates to the new control room itself, so don't race it with a redirect.
  const { data: session } = useSession()
  if (session?.organization && create.isIdle) return <Navigate to="/app" replace />

  const fields = create.error instanceof ApiError ? create.error.fieldErrors() : {}
  const orgExists = create.error instanceof ApiError && create.error.code === 'already_member'

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex h-14 items-center justify-between px-5 sm:px-8">
        <Logo />
        <Button variant="ghost" size="sm" onClick={() => signOut.mutate()}>
          Sign out
        </Button>
      </header>
      <main className="flex flex-1 justify-center px-5 pt-[6vh] pb-16">
        <div className="w-full max-w-[440px]">
          <p className="text-[13px] text-ink-3">Step {step} of 2</p>
          {step === 1 ? (
            <>
              <h1 className="mt-1 text-xl font-semibold tracking-[-0.01em]">Tell us about your organization</h1>
              <p className="mt-1 text-[13px] text-ink-2">Customers see this name when they join your queue.</p>
              <form
                className="mt-7 flex flex-col gap-4"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (org.name.trim().length >= 2) setStep(2)
                }}
              >
                <Field label="Organization name" error={fields.name}>
                  {(id) => <Input id={id} required minLength={2} maxLength={120} autoFocus placeholder="e.g. Riverside Dental" value={org.name} onChange={(e) => setOrg({ ...org, name: e.target.value })} />}
                </Field>
                <Field label="Type">
                  {(id) => (
                    <Select id={id} value={org.kind} onChange={(e) => setOrg({ ...org, kind: e.target.value as OrgKind })}>
                      {Object.entries(ORG_KIND_LABEL).map(([v, l]) => (
                        <option key={v} value={v}>{l}</option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label="Time zone" hint="Used for daily token numbering and peak-hour analytics.">
                  {(id, d) => (
                    <Select id={id} aria-describedby={d} value={org.timezone} onChange={(e) => setOrg({ ...org, timezone: e.target.value })}>
                      {tzList.map((t) => (
                        <option key={t} value={t}>{t.replaceAll('_', ' ')}</option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Button type="submit" variant="primary" size="lg" className="mt-1" disabled={org.name.trim().length < 2}>
                  Continue
                </Button>
              </form>
            </>
          ) : (
            <>
              <h1 className="mt-1 text-xl font-semibold tracking-[-0.01em]">Create your first queue</h1>
              <p className="mt-1 text-[13px] text-ink-2">You can add more queues and counters later. Empty fields use the suggestion shown.</p>
              <form className="mt-7 flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); create.mutate() }}>
                {create.isError && !orgExists && (
                  <Alert>
                    {(create.error as Error).message}
                    {Object.entries(fields).map(([field, message]) => (
                      <span key={field} className="block">
                        {FIELD_LABEL[field] ?? field}: {message}
                      </span>
                    ))}
                  </Alert>
                )}
                {orgExists && (
                  <Alert tone="warn">
                    Your organization already exists.{' '}
                    <button type="button" className="font-medium underline" onClick={() => createQueueOnly.mutate()}>
                      Go to queues
                    </button>
                  </Alert>
                )}
                <Field label="Queue name">
                  {(id) => <Input id={id} placeholder={suggestion.name} maxLength={80} value={queue.name} onChange={(e) => setQueue({ ...queue, name: e.target.value })} />}
                </Field>
                <div className="grid grid-cols-3 gap-3">
                  <Field label="Token prefix" hint={`e.g. ${(queue.token_prefix || suggestion.prefix).toUpperCase()}-001`}>
                    {(id, d) => <Input id={id} aria-describedby={d} placeholder={suggestion.prefix} maxLength={3} pattern="[A-Za-z]{1,3}" value={queue.token_prefix} onChange={(e) => setQueue({ ...queue, token_prefix: e.target.value.replace(/[^a-z]/gi, '').toUpperCase() })} className="font-mono uppercase" />}
                  </Field>
                  <Field label="Avg. minutes" hint="per customer">
                    {(id, d) => <Input id={id} aria-describedby={d} type="number" inputMode="numeric" min={1} max={240} placeholder={String(suggestion.minutes)} value={queue.default_service_minutes} onChange={(e) => setQueue({ ...queue, default_service_minutes: e.target.value })} />}
                  </Field>
                  <Field label="Counters" hint="serving at once">
                    {(id, d) => <Input id={id} aria-describedby={d} type="number" inputMode="numeric" min={1} max={20} value={queue.counters} onChange={(e) => setQueue({ ...queue, counters: e.target.value })} />}
                  </Field>
                </div>
                <div className="mt-1 flex gap-2">
                  <Button size="lg" onClick={() => setStep(1)} disabled={create.isPending}>
                    Back
                  </Button>
                  <Button type="submit" variant="primary" size="lg" className="flex-1" loading={create.isPending}>
                    Create and open control room
                  </Button>
                </div>
              </form>
            </>
          )}
        </div>
      </main>
    </div>
  )
}
