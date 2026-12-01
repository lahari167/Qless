import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { UserPlus } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Alert, Button, Dialog, ErrorState, Field, Input, PageHeader, Select, SkeletonRows } from '../components/ui'
import { api, ApiError } from '../lib/api'
import { ORG_KIND_LABEL } from '../lib/format'
import { useDocumentTitle } from '../lib/hooks'
import { canManage, useSession, useSignOut } from '../lib/session'
import type { Member, Organization, OrgKind, Role } from '../lib/types'

function Section({ title, description, children }: { title: string; description: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-4 border-t border-line py-8 first:border-t-0 first:pt-0 md:grid-cols-[240px_minmax(0,1fr)] md:gap-10">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="mt-1 text-[13px] text-ink-2">{description}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  )
}

const ROLE_LABEL: Record<Role, string> = { owner: 'Owner', admin: 'Admin', staff: 'Staff' }

function OrganizationForm({ org, editable }: { org: Organization; editable: boolean }) {
  const qc = useQueryClient()
  const tzList = useMemo(() => (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [org.timezone], [org.timezone])
  const [f, setF] = useState({ name: org.name, kind: org.kind, timezone: org.timezone })
  useEffect(() => setF({ name: org.name, kind: org.kind, timezone: org.timezone }), [org])
  const save = useMutation({
    mutationFn: () => api<Organization>('/organization', { method: 'PATCH', body: f }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['session'] }),
  })
  const dirty = f.name !== org.name || f.kind !== org.kind || f.timezone !== org.timezone
  const fe = save.error instanceof ApiError ? save.error.fieldErrors() : {}

  return (
    <form className="flex max-w-md flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
      {save.isError && !Object.keys(fe).length && <Alert>{(save.error as Error).message}</Alert>}
      {save.isSuccess && !dirty && <Alert tone="accent">Saved.</Alert>}
      <Field label="Name" error={fe.name}>
        {(id) => <Input id={id} disabled={!editable} value={f.name} maxLength={120} onChange={(e) => setF({ ...f, name: e.target.value })} />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Type">
          {(id) => (
            <Select id={id} disabled={!editable} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as OrgKind })}>
              {Object.entries(ORG_KIND_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Time zone">
          {(id) => (
            <Select id={id} disabled={!editable} value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })}>
              {tzList.map((t) => <option key={t} value={t}>{t.replaceAll('_', ' ')}</option>)}
            </Select>
          )}
        </Field>
      </div>
      {editable ? (
        <div>
          <Button type="submit" variant="primary" disabled={!dirty} loading={save.isPending}>Save changes</Button>
        </div>
      ) : (
        <p className="text-[13px] text-ink-3">{org.is_demo ? 'The shared demo workspace is read-only here.' : 'Only the owner can change organization details.'}</p>
      )}
    </form>
  )
}

function AddMemberDialog({ open, onClose, allowAdmin }: { open: boolean; onClose: () => void; allowAdmin: boolean }) {
  const qc = useQueryClient()
  const blank = { full_name: '', email: '', password: '', role: 'staff' as 'staff' | 'admin' }
  const [f, setF] = useState(blank)
  const add = useMutation({
    mutationFn: () => api<Member>('/organization/members', { method: 'POST', body: f }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['members'] })
      onClose()
    },
  })
  useEffect(() => {
    if (open) {
      setF(blank)
      add.reset()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const fe = add.error instanceof ApiError ? add.error.fieldErrors() : {}
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add a team member"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="member-form" variant="primary" loading={add.isPending}>Add member</Button>
        </>
      }
    >
      <form id="member-form" className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); add.mutate() }} noValidate>
        {add.isError && !Object.keys(fe).length && <Alert>{(add.error as Error).message}</Alert>}
        <Field label="Name" error={fe.full_name}>
          {(id) => <Input id={id} autoFocus value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} invalid={!!fe.full_name} />}
        </Field>
        <Field label="Email" error={fe.email}>
          {(id) => <Input id={id} type="email" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} invalid={!!fe.email} />}
        </Field>
        <Field label="Initial password" hint="Share it with them privately. At least 10 characters." error={fe.password}>
          {(id, d) => <Input id={id} aria-describedby={d} type="text" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} invalid={!!fe.password} className="font-mono" />}
        </Field>
        <Field label="Role" hint="Staff run counters. Admins also configure queues and the team.">
          {(id, d) => (
            <Select id={id} aria-describedby={d} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as 'staff' | 'admin' })}>
              <option value="staff">Staff</option>
              {allowAdmin && <option value="admin">Admin</option>}
            </Select>
          )}
        </Field>
      </form>
    </Dialog>
  )
}

function Team({ role, readOnly }: { role: Role; readOnly: boolean }) {
  const qc = useQueryClient()
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const members = useQuery({ queryKey: ['members'], queryFn: () => api<Member[]>('/organization/members') })
  const onErr = (e: Error) => setError(e.message)
  const update = useMutation({
    mutationFn: ({ id, role }: { id: string; role: 'admin' | 'staff' }) => api(`/organization/members/${id}`, { method: 'PATCH', body: { role } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['members'] }),
    onError: onErr,
  })
  const remove = useMutation({
    mutationFn: (id: string) => api(`/organization/members/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['members'] }),
    onError: onErr,
  })
  const isOwner = role === 'owner' && !readOnly
  const manage = canManage(role) && !readOnly

  return (
    <div>
      {error && <div className="mb-3"><Alert onDismiss={() => setError(null)}>{error}</Alert></div>}
      <div className="rounded-panel border border-line bg-surface">
        {members.isPending ? (
          <SkeletonRows rows={3} />
        ) : members.isError ? (
          <ErrorState error={members.error} onRetry={() => members.refetch()} />
        ) : (
          <ul className="divide-y divide-line">
            {members.data.map((m) => {
              const canEdit = isOwner && m.role !== 'owner'
              const canRemove = manage && m.role !== 'owner' && !m.is_you && (isOwner || m.role === 'staff')
              return (
                <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="truncate text-sm font-medium">
                      {m.full_name}
                      {m.is_you && <span className="ml-1.5 font-normal text-ink-3">(you)</span>}
                    </p>
                    <p className="truncate text-[13px] text-ink-3">{m.email}</p>
                  </div>
                  {canEdit ? (
                    <Select aria-label={`Role for ${m.full_name}`} className="h-8 w-28 text-[13px]" value={m.role} onChange={(e) => update.mutate({ id: m.id, role: e.target.value as 'admin' | 'staff' })}>
                      <option value="admin">Admin</option>
                      <option value="staff">Staff</option>
                    </Select>
                  ) : (
                    <span className="w-28 text-[13px] text-ink-2">{ROLE_LABEL[m.role]}</span>
                  )}
                  {canRemove ? (
                    <Button size="sm" variant="danger-ghost" loading={remove.isPending && remove.variables === m.id} onClick={() => window.confirm(`Remove ${m.full_name} from the organization? They will lose access immediately.`) && remove.mutate(m.id)}>
                      Remove
                    </Button>
                  ) : (
                    <span className="w-[74px]" aria-hidden />
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
      {manage && (
        <Button className="mt-3" size="sm" icon={<UserPlus className="size-3.5" />} onClick={() => setAdding(true)}>
          Add member
        </Button>
      )}
      <AddMemberDialog open={adding} onClose={() => setAdding(false)} allowAdmin={isOwner} />
    </div>
  )
}

export default function SettingsPage() {
  useDocumentTitle('Settings')
  const { data: session } = useSession()
  const signOut = useSignOut()
  if (!session?.organization || !session.role) return null

  return (
    <>
      <PageHeader title="Settings" description="Organization details, team access and your account." />
      <div className="rounded-panel border border-line bg-surface px-5 py-8 sm:px-8">
        <Section title="Organization" description="Shown to customers on the join page. The time zone sets when daily token numbers reset.">
          <OrganizationForm org={session.organization} editable={session.role === 'owner' && !session.organization.is_demo} />
        </Section>
        <Section
          title="Team"
          description={
            <>
              <strong className="font-medium text-ink">Staff</strong> operate counters and queue status.{' '}
              <strong className="font-medium text-ink">Admins</strong> also create queues, counters and staff accounts.
            </>
          }
        >
          <Team role={session.role} readOnly={session.organization.is_demo} />
        </Section>
        <Section title="Your account" description="Signed in with a secure, HttpOnly session cookie.">
          <dl className="grid max-w-md grid-cols-[100px_1fr] gap-y-2 text-[13px]">
            <dt className="text-ink-3">Name</dt>
            <dd>{session.user.full_name}</dd>
            <dt className="text-ink-3">Email</dt>
            <dd className="truncate">{session.user.email}</dd>
            <dt className="text-ink-3">Role</dt>
            <dd>{ROLE_LABEL[session.role]}</dd>
          </dl>
          <Button className="mt-5" size="sm" onClick={() => signOut.mutate()} loading={signOut.isPending}>
            Sign out
          </Button>
        </Section>
      </div>
    </>
  )
}
