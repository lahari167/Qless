import { Plus, QrCode, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQueues } from '../components/AppShell'
import { CopyButton, publicQueueUrl, QrShare } from '../components/QrShare'
import { QueueFormDialog } from '../components/QueueForm'
import { Button, Dialog, EmptyState, ErrorState, LinkButton, PageHeader, Panel, QueueStatusLabel, SkeletonRows } from '../components/ui'
import { formatDuration } from '../lib/format'
import { useDocumentTitle } from '../lib/hooks'
import { canManage, useSession } from '../lib/session'
import type { QueueT } from '../lib/types'

export default function Queues() {
  useDocumentTitle('Queues')
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { data: session } = useSession()
  const manage = canManage(session?.role ?? null)
  const queues = useQueues()
  const [editing, setEditing] = useState<QueueT | null>(null)
  const [sharing, setSharing] = useState<QueueT | null>(null)
  const creating = params.get('new') === '1' && manage

  return (
    <>
      <PageHeader
        title="Queues"
        description="Each queue has its own public link, token prefix and service counters."
        actions={manage && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setParams({ new: '1' })}>New queue</Button>}
      />

      <Panel>
        {queues.isPending ? (
          <SkeletonRows rows={4} />
        ) : queues.isError ? (
          <ErrorState error={queues.error} onRetry={() => queues.refetch()} />
        ) : queues.data.length === 0 ? (
          <EmptyState
            title="No queues yet"
            body={manage ? 'Create your first queue. It starts paused so you can print the QR code before opening.' : 'Ask an admin to create a queue.'}
            action={manage && <Button variant="primary" size="sm" onClick={() => setParams({ new: '1' })}>Create a queue</Button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full md:min-w-[720px] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-[12px] text-ink-3">
                  <th className="px-4 py-2 font-medium">Queue</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 text-right font-medium">Waiting</th>
                  <th className="px-4 py-2 text-right font-medium max-md:hidden">Counters</th>
                  <th className="px-4 py-2 text-right font-medium max-md:hidden">Avg. service</th>
                  <th className="px-4 py-2 font-medium max-md:hidden">Public link</th>
                  <th className="px-4 py-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {queues.data.map((q) => (
                  <tr key={q.id} className="hover:bg-subtle/60">
                    <td className="px-4 py-3">
                      <Link to={`/app/queues/${q.id}`} className="font-medium hover:underline">{q.name}</Link>
                      <p className="mt-0.5 font-mono text-[12px] text-ink-3">{q.token_prefix}-001</p>
                    </td>
                    <td className="px-4 py-3"><QueueStatusLabel status={q.status} /></td>
                    <td className="px-4 py-3 text-right font-mono tabular">{q.stats?.waiting ?? 0}</td>
                    <td className="px-4 py-3 text-right font-mono tabular text-ink-2 max-md:hidden">
                      {q.counters.filter((c) => c.is_active).length}
                      {q.counters.some((c) => !c.is_active) && <span className="text-ink-3">/{q.counters.length}</span>}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular text-ink-2 max-md:hidden" title={`Configured ${q.default_service_minutes} min; measured blend shown`}>
                      {formatDuration(q.stats?.avg_service_seconds)}
                    </td>
                    <td className="px-4 py-3 max-md:hidden">
                      <div className="flex items-center gap-1">
                        <CopyButton text={publicQueueUrl(q.public_slug)} label="Copy" />
                        <Button size="sm" variant="ghost" icon={<QrCode className="size-3.5" />} onClick={() => setSharing(q)} aria-label={`QR code for ${q.name}`}>
                          QR
                        </Button>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        {manage && (
                          <Button size="sm" variant="ghost" className="max-sm:hidden" onClick={() => setEditing(q)} icon={<Settings2 className="size-3.5" />} aria-label={`Edit ${q.name}`}>
                            Edit
                          </Button>
                        )}
                        <LinkButton to={`/app/queues/${q.id}`} size="sm" aria-label={`Open ${q.name} control room`}>Open</LinkButton>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <QueueFormDialog
        open={creating}
        onClose={() => setParams({})}
        onSaved={(q) => navigate(`/app/queues/${q.id}`)}
      />
      <QueueFormDialog open={!!editing} queue={editing ?? undefined} onClose={() => setEditing(null)} />
      <Dialog open={!!sharing} onClose={() => setSharing(null)} title={sharing ? `Share “${sharing.name}”` : 'Share'} size="lg">
        {sharing && <QrShare slug={sharing.public_slug} queueName={sharing.name} orgName={session?.organization?.name} />}
      </Dialog>
    </>
  )
}
