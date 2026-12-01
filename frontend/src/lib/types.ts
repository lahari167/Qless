export type Role = 'owner' | 'admin' | 'staff'
export type OrgKind = 'clinic' | 'college_office' | 'service_centre' | 'small_business' | 'other'
export type QueueStatus = 'open' | 'paused' | 'closed'
export type TokenStatus = 'waiting' | 'called' | 'serving' | 'completed' | 'skipped' | 'cancelled'
export type TokenAction = 'start' | 'complete' | 'skip' | 'cancel' | 'requeue'

export interface User {
  id: string
  email: string
  full_name: string
}

export interface Organization {
  id: string
  name: string
  slug: string
  kind: OrgKind
  timezone: string
  is_demo: boolean
}

export interface Session {
  user: User
  organization: Organization | null
  role: Role | null
}

export interface StaffToken {
  id: string
  code: string
  number: number
  customer_name: string | null
  status: TokenStatus
  counter_id: string | null
  service_date: string
  created_at: string
  called_at: string | null
  started_at: string | null
  finished_at: string | null
  cancel_reason: string | null
}

export interface WaitingToken extends StaffToken {
  position: number
  waited_seconds: number
}

export interface CounterT {
  id: string
  queue_id: string
  name: string
  is_active: boolean
  current_token: StaffToken | null
}

export interface QueueStats {
  waiting: number
  active: number
  completed_today: number
  joined_today: number
  avg_wait_seconds_today: number | null
  estimated_wait_seconds: number
  avg_service_seconds: number
  active_counters: number
}

export interface QueueT {
  id: string
  name: string
  description: string | null
  public_slug: string
  token_prefix: string
  status: QueueStatus
  default_service_minutes: number
  max_waiting: number | null
  created_at: string
  counters: CounterT[]
  stats: QueueStats | null
}

export interface QueueBoard {
  queue: QueueT
  waiting: WaitingToken[]
  recent: StaffToken[]
  server_time: string
}

export interface CounterDesk {
  counter: CounterT
  queue: QueueT
  up_next: WaitingToken[]
  served_today: number
  server_time: string
}

export interface NowServing {
  code: string
  counter_name: string
  status: 'called' | 'serving'
}

export interface PublicQueue {
  name: string
  description: string | null
  organization_name: string
  status: QueueStatus
  accepting: boolean
  waiting: number
  estimated_wait_seconds: number
  now_serving: NowServing[]
  server_time: string
}

export interface PublicToken {
  id: string
  code: string
  status: TokenStatus
  customer_name: string | null
  queue_name: string
  queue_slug: string
  queue_status: QueueStatus
  organization_name: string
  position: number | null
  ahead: number | null
  estimated_wait_seconds: number | null
  approaching: boolean
  counter_name: string | null
  now_serving: NowServing[]
  created_at: string
  called_at: string | null
  finished_at: string | null
  cancel_reason: string | null
  server_time: string
  poll_after_ms: number
}

export interface JoinResult {
  token: PublicToken
  secret: string
  created: boolean
}

export interface Member {
  id: string
  user_id: string
  email: string
  full_name: string
  role: Role
  created_at: string
  is_you: boolean
}

export interface Activity {
  id: number
  token_id: string
  code: string
  queue_name: string
  from_status: TokenStatus | null
  to_status: TokenStatus
  counter_name: string | null
  actor_name: string | null
  created_at: string
}

export interface Analytics {
  range_days: number
  start_date: string
  end_date: string
  timezone: string
  totals: {
    joined: number
    completed: number
    cancelled: number
    skipped: number
    completion_rate: number | null
    avg_wait_seconds: number | null
    p90_wait_seconds: number | null
    avg_service_seconds: number | null
    peak_hour: number | null
  }
  daily: { date: string; joined: number; completed: number; avg_wait_seconds: number | null }[]
  hourly: { hour: number; joined: number; avg_wait_seconds: number | null }[]
  queues: {
    queue_id: string
    name: string
    joined: number
    completed: number
    dropped: number
    avg_wait_seconds: number | null
    avg_service_seconds: number | null
  }[]
  counters: {
    counter_id: string
    name: string
    queue_name: string
    completed: number
    avg_service_seconds: number | null
  }[]
}
