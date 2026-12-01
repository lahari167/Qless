import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../lib/api'
import type { CounterT, QueueT } from '../lib/types'
import { Alert, Button, Dialog, Input } from './ui'

function CounterRow({ counter, onError }: { counter: CounterT; onError: (m: string) => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState(counter.name)
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['board', counter.queue_id] })
    qc.invalidateQueries({ queryKey: ['queues'] })
  }
  const update = useMutation({
    mutationFn: (body: Partial<Pick<CounterT, 'name' | 'is_active'>>) => api(`/counters/${counter.id}`, { method: 'PATCH', body }),
    onSuccess: refresh,
    onError: (e: Error) => {
      setName(counter.name)
      onError(e.message)
    },
  })
  const remove = useMutation({
    mutationFn: () => api(`/counters/${counter.id}`, { method: 'DELETE' }),
    onSuccess: refresh,
    onError: (e: Error) => onError(e.message),
  })
  const busy = !!counter.current_token

  return (
    <li className="flex items-center gap-2 py-2">
      <Input
        aria-label="Counter name"
        value={name}
        maxLength={40}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => name.trim() && name.trim() !== counter.name && update.mutate({ name: name.trim() })}
        className="h-8 flex-1"
      />
      <label className="flex h-8 cursor-pointer items-center gap-2 px-2 text-[13px] text-ink-2">
        <input
          type="checkbox"
          className="size-4 accent-[var(--color-accent)]"
          checked={counter.is_active}
          disabled={update.isPending || (busy && counter.is_active)}
          onChange={(e) => update.mutate({ is_active: e.target.checked })}
        />
        Active
      </label>
      <Button
        size="sm"
        variant="danger-ghost"
        aria-label={`Remove ${counter.name}`}
        disabled={busy}
        loading={remove.isPending}
        onClick={() => window.confirm(`Remove ${counter.name}? Its history stays in analytics without a counter name.`) && remove.mutate()}
        icon={<Trash2 className="size-3.5" />}
      />
    </li>
  )
}

export function CountersDialog({ open, onClose, queue }: { open: boolean; onClose: () => void; queue: QueueT }) {
  const qc = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const [newName, setNewName] = useState('')
  const add = useMutation({
    mutationFn: () => api(`/queues/${queue.id}/counters`, { method: 'POST', body: { name: newName.trim() } }),
    onSuccess: () => {
      setNewName('')
      qc.invalidateQueries({ queryKey: ['board', queue.id] })
      qc.invalidateQueries({ queryKey: ['queues'] })
    },
    onError: (e: Error) => setError(e.message),
  })

  return (
    <Dialog open={open} onClose={onClose} title="Service counters" footer={<Button onClick={onClose}>Done</Button>}>
      <p className="text-[13px] text-ink-2">
        Active counters can call customers and count towards wait estimates. A counter that is serving someone can't be switched off or removed.
      </p>
      {error && <div className="mt-3"><Alert onDismiss={() => setError(null)}>{error}</Alert></div>}
      <ul className="mt-3 divide-y divide-line">
        {queue.counters.map((c) => (
          <CounterRow key={c.id} counter={c} onError={setError} />
        ))}
      </ul>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (newName.trim()) add.mutate()
        }}
      >
        <Input aria-label="New counter name" placeholder="e.g. Window C" value={newName} maxLength={40} onChange={(e) => setNewName(e.target.value)} className="h-8" />
        <Button type="submit" size="sm" icon={<Plus className="size-3.5" />} loading={add.isPending} disabled={!newName.trim()}>
          Add
        </Button>
      </form>
    </Dialog>
  )
}
