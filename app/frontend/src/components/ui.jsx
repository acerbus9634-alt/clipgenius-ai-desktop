import { AlertTriangle, Inbox, Loader2, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'

/* ---------- Spinner ---------- */
export function Spinner({ size = 16, className = '' }) {
  return <Loader2 size={size} className={`animate-spin ${className}`} />
}

/* ---------- Skeletons ---------- */
export function Skeleton({ className = '' }) {
  return <div className={`skeleton ${className}`} />
}

export function SkeletonCard() {
  return (
    <div className="panel overflow-hidden">
      <Skeleton className="h-36 w-full rounded-none" />
      <div className="space-y-2 p-4">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
      </div>
    </div>
  )
}

export function SkeletonGrid({ count = 3 }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }).map((_, i) => (
        <SkeletonCard key={i} />
      ))}
    </div>
  )
}

/* ---------- Error state ---------- */
export function ErrorState({ error, onRetry, title = 'Something went wrong' }) {
  const message =
    typeof error === 'string' ? error : error?.message || 'Unexpected error'
  return (
    <div className="panel flex flex-col items-center gap-3 px-6 py-10 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-red-500/10">
        <AlertTriangle size={20} className="text-[var(--danger)]" />
      </span>
      <div>
        <p className="font-semibold">{title}</p>
        <p className="mt-1 text-sm text-[var(--muted-foreground)]">{message}</p>
      </div>
      {onRetry && (
        <button onClick={onRetry} className="btn btn-ghost">
          <RefreshCw size={14} /> Retry
        </button>
      )}
    </div>
  )
}

/* ---------- Empty state ---------- */
export function EmptyState({ title, description, action, icon: Icon = Inbox }) {
  return (
    <div className="panel flex flex-col items-center gap-3 px-6 py-12 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--card-2)]">
        <Icon size={22} className="text-[var(--muted-foreground)]" />
      </span>
      <div>
        <p className="font-semibold">{title}</p>
        {description && (
          <p className="mt-1 max-w-md text-sm text-[var(--muted-foreground)]">{description}</p>
        )}
      </div>
      {action}
    </div>
  )
}

/* ---------- Progress bar ---------- */
export function ProgressBar({ value = 0, label, sublabel, accent = 'var(--primary)' }) {
  const v = Math.max(0, Math.min(100, Math.round(value || 0)))
  return (
    <div className="w-full">
      {(label || sublabel) && (
        <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
          <span className="text-[var(--muted-foreground)]">{label}</span>
          <span className="mono font-semibold text-[var(--foreground)]">{v}%</span>
        </div>
      )}
      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--card-2)]">
        <div
          className="h-full rounded-full transition-[width] duration-500 ease-out"
          style={{ width: `${v}%`, background: `linear-gradient(90deg, ${accent}, var(--accent))` }}
        />
      </div>
      {sublabel && (
        <p className="mt-1.5 text-xs text-[var(--muted-foreground)]">{sublabel}</p>
      )}
    </div>
  )
}

/* ---------- Badge ---------- */
export function Badge({ children, className = '' }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${className}`}
    >
      {children}
    </span>
  )
}

/* ---------- Section heading ---------- */
export function SectionHeading({ title, subtitle, action }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {subtitle && (
          <p className="mt-0.5 text-sm text-[var(--muted-foreground)]">{subtitle}</p>
        )}
      </div>
      {action}
    </div>
  )
}

/* ---------- Async boundary: loading / error / empty / data ---------- */
export function AsyncBoundary({ loading, error, onRetry, empty, isEmpty, children }) {
  if (loading) return <SkeletonGrid />
  if (error) return <ErrorState error={error} onRetry={onRetry} />
  if (isEmpty && empty) return empty
  return children
}

/* ---------- Small labelled control used across panels ---------- */
export function Field({ label, hint, children, className = '' }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
        {label}
        {hint != null && <span className="mono normal-case text-[var(--accent)]">{hint}</span>}
      </span>
      {children}
    </label>
  )
}

export function BackLink({ to, children }) {
  return (
    <Link to={to} className="text-sm text-[var(--muted-foreground)] transition hover:text-[var(--foreground)]">
      ← {children}
    </Link>
  )
}
