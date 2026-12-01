import clsx from 'clsx'
import { AlertCircle, Loader2, RotateCw, WifiOff, X } from 'lucide-react'
import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { Link } from 'react-router-dom'
import { ApiError } from '../lib/api'
import { useOnline } from '../lib/hooks'
import type { QueueStatus, TokenStatus } from '../lib/types'
import { TOKEN_STATUS_LABEL } from '../lib/format'

/* ---------- Button ---------- */

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-ghost'
type Size = 'sm' | 'md' | 'lg' | 'xl'

const variantCls: Record<Variant, string> = {
  primary:
    'bg-accent text-white hover:bg-accent-ink active:bg-accent-ink disabled:bg-accent/50 border border-transparent',
  secondary:
    'bg-surface text-ink border border-line-strong hover:bg-subtle active:bg-line disabled:text-ink-3',
  ghost: 'text-ink-2 hover:bg-subtle hover:text-ink border border-transparent disabled:text-ink-3',
  danger: 'bg-danger text-white hover:bg-[#991b1b] border border-transparent disabled:opacity-50',
  'danger-ghost': 'text-danger hover:bg-danger-wash border border-transparent disabled:opacity-50',
}
const sizeCls: Record<Size, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5',
  md: 'h-9 px-3.5 text-sm gap-2',
  lg: 'h-11 px-4 text-[15px] gap-2',
  xl: 'h-14 px-6 text-base gap-2.5',
}

export function buttonClass(variant: Variant = 'secondary', size: Size = 'md', className?: string) {
  return clsx(
    'inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-control font-medium transition-colors duration-150 disabled:cursor-not-allowed',
    variantCls[variant],
    sizeCls[size],
    className,
  )
}

/** A router link that looks like a button (never nest a <button> inside an <a>). */
export function LinkButton({ to, variant, size, icon, children, className, ...rest }: { to: string; variant?: Variant; size?: Size; icon?: ReactNode; children: ReactNode; className?: string } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  return (
    <Link to={to} className={buttonClass(variant, size, className)} {...rest}>
      {icon}
      {children}
    </Link>
  )
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  loading?: boolean
  icon?: ReactNode
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, icon, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClass(variant, size, className)}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  )
})

/* ---------- Form fields ---------- */

const controlCls =
  'w-full rounded-control border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-3 transition-colors hover:border-ink-3/60 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-subtle disabled:text-ink-3 aria-[invalid=true]:border-danger'

interface FieldProps {
  label: string
  hint?: ReactNode
  error?: string
  children: (id: string, describedBy: string | undefined) => ReactNode
  className?: string
  optional?: boolean
}

export function Field({ label, hint, error, children, className, optional }: FieldProps) {
  const id = useId()
  const descId = `${id}-desc`
  return (
    <div className={clsx('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-[13px] font-medium text-ink">
        {label}
        {optional && <span className="ml-1 font-normal text-ink-3">optional</span>}
      </label>
      {children(id, hint || error ? descId : undefined)}
      {error ? (
        <p id={descId} className="text-[13px] text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={descId} className="text-[13px] text-ink-3">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(
  function Input({ className, invalid, ...rest }, ref) {
    return <input ref={ref} aria-invalid={invalid || undefined} className={clsx(controlCls, 'h-9', className)} {...rest} />
  },
)

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={clsx(controlCls, 'min-h-20 py-2', className)} {...rest} />
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={clsx(controlCls, 'h-9 appearance-none bg-[length:16px] bg-[right_10px_center] bg-no-repeat pr-9', className)}
      style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2376756F' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" }}
      {...rest}
    >
      {children}
    </select>
  )
}

/* ---------- Status ---------- */

const queueStatusTone: Record<QueueStatus, { dot: string; label: string }> = {
  open: { dot: 'bg-accent', label: 'Open' },
  paused: { dot: 'bg-warn', label: 'Paused' },
  closed: { dot: 'bg-ink-3', label: 'Closed' },
}

export function QueueStatusLabel({ status, className }: { status: QueueStatus; className?: string }) {
  const t = queueStatusTone[status]
  return (
    <span className={clsx('inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-2', className)}>
      <span className={clsx('size-1.5 rounded-full', t.dot, status === 'open' && 'animate-live')} aria-hidden />
      {t.label}
    </span>
  )
}

const tokenTone: Record<TokenStatus, string> = {
  waiting: 'bg-ink-3',
  called: 'bg-warn',
  serving: 'bg-accent',
  completed: 'bg-ink',
  skipped: 'bg-line-strong',
  cancelled: 'bg-danger',
}

export function TokenStatusLabel({ status }: { status: TokenStatus }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-ink-2">
      <span className={clsx('size-1.5 rounded-full', tokenTone[status])} aria-hidden />
      {TOKEN_STATUS_LABEL[status]}
    </span>
  )
}

/* ---------- Feedback ---------- */

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={clsx('size-4 animate-spin text-ink-3', className)} aria-hidden />
}

export function FullPageSpinner({ label }: { label: string }) {
  return (
    <div className="flex min-h-dvh items-center justify-center gap-2 text-ink-3" role="status">
      <Spinner />
      <span className="text-[13px]">{label}…</span>
    </div>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx('animate-skeleton rounded bg-subtle', className)} aria-hidden />
}

export function SkeletonRows({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <div className={clsx('divide-y divide-line', className)} role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-11 items-center gap-4 px-4">
          <Skeleton className="h-3 w-14" />
          <Skeleton className="h-3 w-32" />
          <Skeleton className="ml-auto h-3 w-12" />
        </div>
      ))}
    </div>
  )
}

export function EmptyState({ title, body, action, className }: { title: string; body?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={clsx('flex flex-col items-start gap-3 px-5 py-10 sm:items-center sm:text-center', className)}>
      <div>
        <p className="font-medium text-ink">{title}</p>
        {body && <p className="mt-1 max-w-sm text-[13px] text-ink-2">{body}</p>}
      </div>
      {action}
    </div>
  )
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  return 'Something went wrong. Please try again.'
}

export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  return (
    <div role="alert" className={clsx('flex flex-col items-start gap-3 px-5 py-10 sm:items-center sm:text-center', className)}>
      <div>
        <p className="font-medium text-ink">Could not load this</p>
        <p className="mt-1 max-w-sm text-[13px] text-ink-2">{errorMessage(error)}</p>
      </div>
      {onRetry && (
        <Button size="sm" onClick={onRetry} icon={<RotateCw className="size-3.5" />}>
          Try again
        </Button>
      )}
    </div>
  )
}

export function Alert({ tone = 'danger', children, onDismiss }: { tone?: 'danger' | 'warn' | 'accent' | 'neutral'; children: ReactNode; onDismiss?: () => void }) {
  const cls = {
    danger: 'bg-danger-wash text-danger border-danger/20',
    warn: 'bg-warn-wash text-warn border-warn/20',
    accent: 'bg-accent-wash text-accent-ink border-accent-line',
    neutral: 'bg-subtle text-ink-2 border-line',
  }[tone]
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={clsx('flex items-start gap-2 rounded-control border px-3 py-2 text-[13px]', cls)}>
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
      {onDismiss && (
        <button type="button" onClick={onDismiss} className="-m-1 rounded p-1 opacity-70 hover:opacity-100" aria-label="Dismiss">
          <X className="size-3.5" />
        </button>
      )}
    </div>
  )
}

export function OfflineBanner() {
  const online = useOnline()
  if (online) return null
  return (
    <div role="status" className="flex items-center justify-center gap-2 bg-ink px-4 py-2 text-[13px] text-white">
      <WifiOff className="size-3.5" aria-hidden />
      You're offline. Live updates are paused and will resume when you reconnect.
    </div>
  )
}

/* ---------- Layout ---------- */

export function PageHeader({ title, description, actions, back }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {back}
        <h1 className="text-xl font-semibold tracking-[-0.01em] text-balance">{title}</h1>
        {description && <p className="mt-1 text-[13px] text-ink-2">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

export function Panel({ title, actions, children, className, bodyClassName, id }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string; id?: string }) {
  return (
    <section id={id} className={clsx('min-w-0 rounded-panel border border-line bg-surface', className)} aria-labelledby={title && id ? `${id}-title` : undefined}>
      {(title || actions) && (
        <div className="flex min-h-12 items-center justify-between gap-3 border-b border-line px-4 py-2">
          {title && <h2 id={id ? `${id}-title` : undefined} className="text-sm font-semibold">{title}</h2>}
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  )
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-line-strong bg-surface px-1 font-mono text-[11px] text-ink-2">
      {children}
    </kbd>
  )
}

/* ---------- Dialog (native <dialog>: focus trap + Esc for free) ---------- */

export function Dialog({ open, onClose, title, children, footer, size = 'md' }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; size?: 'md' | 'lg' }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={clsx(
        'm-auto w-[calc(100%-2rem)] rounded-panel border border-line bg-surface p-0 text-ink shadow-overlay backdrop:backdrop-blur-[1px]',
        size === 'md' ? 'max-w-md' : 'max-w-xl',
      )}
    >
      {open && (
        <div className="flex max-h-[85dvh] flex-col">
          <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
            <h2 className="text-[15px] font-semibold">{title}</h2>
            <button type="button" onClick={onClose} className="-mr-1.5 rounded p-1.5 text-ink-3 hover:bg-subtle hover:text-ink" aria-label="Close">
              <X className="size-4" />
            </button>
          </div>
          <div className="overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
        </div>
      )}
    </dialog>
  )
}

/* ---------- Metric (inline, no card) ---------- */

export function Metric({ label, value, sub, className }: { label: string; value: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={clsx('min-w-0', className)}>
      <dt className="text-[12px] font-medium text-ink-3">{label}</dt>
      <dd className="mt-1 font-mono text-xl font-medium tracking-tight tabular text-ink">{value}</dd>
      {sub && <dd className="mt-0.5 text-[12px] text-ink-3">{sub}</dd>}
    </div>
  )
}
