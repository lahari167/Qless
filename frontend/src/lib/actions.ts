import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from './api'
import type { QueueStatus, QueueT, StaffToken, TokenAction } from './types'

/** Shared staff mutations. Every success refreshes the views that depend on queue state. */
export function useQueueActions(queueId: string | undefined) {
  const qc = useQueryClient()
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['board', queueId] })
    qc.invalidateQueries({ queryKey: ['desk'] })
    qc.invalidateQueries({ queryKey: ['queues'] })
    qc.invalidateQueries({ queryKey: ['activity'] })
  }

  const callNext = useMutation({
    mutationFn: (counterId: string) =>
      api<{ token: StaffToken | null; message: string }>(`/counters/${counterId}/call-next`, { method: 'POST' }),
    onSettled: refresh,
  })
  const transition = useMutation({
    mutationFn: ({ tokenId, action }: { tokenId: string; action: TokenAction }) =>
      api<StaffToken>(`/tokens/${tokenId}/transition`, { method: 'POST', body: { action } }),
    onSettled: refresh,
  })
  const setStatus = useMutation({
    mutationFn: (status: QueueStatus) =>
      api<{ queue: QueueT; cancelled_tokens: number }>(`/queues/${queueId}/status`, { method: 'POST', body: { status } }),
    onSettled: refresh,
  })
  const walkIn = useMutation({
    mutationFn: (customer_name: string) =>
      api<{ token: StaffToken; tracking_path: string }>(`/queues/${queueId}/tokens`, {
        method: 'POST',
        body: { customer_name: customer_name.trim() || null },
      }),
    onSettled: refresh,
  })
  return { callNext, transition, setStatus, walkIn, refresh }
}
