import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api, ApiError } from '../lib/api'
import type { QueueT } from '../lib/types'
import { Alert, Button, Dialog, Field, Input, Textarea } from './ui'

interface FormState {
  name: string
  description: string
  token_prefix: string
  default_service_minutes: string
  max_waiting: string
  counters: string
}

const blank: FormState = { name: '', description: '', token_prefix: 'A', default_service_minutes: '5', max_waiting: '', counters: '1' }

export function QueueFormDialog({ open, onClose, queue, onSaved }: { open: boolean; onClose: () => void; queue?: QueueT; onSaved?: (q: QueueT) => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState<FormState>(blank)

  useEffect(() => {
    if (!open) return
    setF(
      queue
        ? {
            name: queue.name,
            description: queue.description ?? '',
            token_prefix: queue.token_prefix,
            default_service_minutes: String(queue.default_service_minutes),
            max_waiting: queue.max_waiting ? String(queue.max_waiting) : '',
            counters: String(queue.counters.length),
          }
        : blank,
    )
  }, [open, queue])

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: f.name.trim(),
        description: f.description.trim() || null,
        token_prefix: f.token_prefix.toUpperCase(),
        default_service_minutes: Number(f.default_service_minutes),
        max_waiting: f.max_waiting ? Number(f.max_waiting) : null,
      }
      if (queue) return api<QueueT>(`/queues/${queue.id}`, { method: 'PATCH', body })
      const n = Math.min(Math.max(Number(f.counters) || 1, 1), 20)
      return api<QueueT>('/queues', {
        method: 'POST',
        body: { ...body, counters: Array.from({ length: n }, (_, i) => `Counter ${i + 1}`) },
      })
    },
    onSuccess: (q) => {
      qc.invalidateQueries({ queryKey: ['queues'] })
      qc.invalidateQueries({ queryKey: ['board', q.id] })
      onSaved?.(q)
      onClose()
    },
  })

  useEffect(() => {
    if (!open) save.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const fe = save.error instanceof ApiError ? save.error.fieldErrors() : {}
  const set = (k: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value })

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={queue ? 'Queue settings' : 'New queue'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="queue-form" loading={save.isPending}>
            {queue ? 'Save changes' : 'Create queue'}
          </Button>
        </>
      }
    >
      <form id="queue-form" className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }} noValidate>
        {save.isError && !Object.keys(fe).length && <Alert>{(save.error as Error).message}</Alert>}
        <Field label="Name" error={fe.name}>
          {(id, d) => <Input id={id} aria-describedby={d} autoFocus maxLength={80} value={f.name} onChange={set('name')} invalid={!!fe.name} placeholder="e.g. Pharmacy pickup" />}
        </Field>
        <Field label="Note for customers" optional error={fe.description} hint="Shown on the join page.">
          {(id, d) => <Textarea id={id} aria-describedby={d} maxLength={500} value={f.description} onChange={set('description')} rows={2} />}
        </Field>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Token prefix" error={fe.token_prefix} hint={`${f.token_prefix || 'A'}-001`}>
            {(id, d) => <Input id={id} aria-describedby={d} maxLength={3} value={f.token_prefix} onChange={(e) => setF({ ...f, token_prefix: e.target.value.replace(/[^a-z]/gi, '').toUpperCase() })} className="font-mono" invalid={!!fe.token_prefix} />}
          </Field>
          <Field label="Avg. service" error={fe.default_service_minutes} hint="minutes">
            {(id, d) => <Input id={id} aria-describedby={d} type="number" inputMode="numeric" min={1} max={240} value={f.default_service_minutes} onChange={set('default_service_minutes')} invalid={!!fe.default_service_minutes} />}
          </Field>
          <Field label="Max waiting" optional error={fe.max_waiting} hint="Blank = no limit">
            {(id, d) => <Input id={id} aria-describedby={d} type="number" inputMode="numeric" min={1} value={f.max_waiting} onChange={set('max_waiting')} invalid={!!fe.max_waiting} />}
          </Field>
          {!queue && (
            <Field label="Counters" hint="You can rename them later">
              {(id, d) => <Input id={id} aria-describedby={d} type="number" inputMode="numeric" min={1} max={20} value={f.counters} onChange={set('counters')} />}
            </Field>
          )}
        </div>
        <p className="text-[12px] text-ink-3">
          Average service time seeds the wait estimate. Once customers are served, QueueLess blends in the measured durations automatically.
        </p>
      </form>
    </Dialog>
  )
}
