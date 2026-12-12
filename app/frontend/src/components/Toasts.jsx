import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { CheckCircle2, AlertTriangle, Info, XCircle, X } from 'lucide-react'

const ToastContext = createContext(null)

const ICONS = {
  success: <CheckCircle2 size={16} className="text-[var(--success)]" />,
  error: <XCircle size={16} className="text-[var(--danger)]" />,
  warning: <AlertTriangle size={16} className="text-[var(--warning)]" />,
  info: <Info size={16} className="text-[var(--accent)]" />,
}

let nextId = 1

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])

  const dismiss = useCallback((id) => {
    setToasts((list) => list.filter((t) => t.id !== id))
  }, [])

  const push = useCallback(
    (message, type = 'info', timeout = 4500) => {
      const id = nextId++
      setToasts((list) => [...list, { id, message, type }])
      if (timeout > 0) setTimeout(() => dismiss(id), timeout)
      return id
    },
    [dismiss],
  )

  const value = useMemo(
    () => ({
      toasts,
      dismiss,
      toast: push,
      success: (m) => push(m, 'success'),
      error: (m) => push(m, 'error', 7000),
      warning: (m) => push(m, 'warning'),
      info: (m) => push(m, 'info'),
    }),
    [toasts, dismiss, push],
  )

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="fixed bottom-4 right-4 z-[100] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="animate-fade-in flex items-start gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3.5 py-3 shadow-2xl shadow-black/50"
          >
            <span className="mt-0.5 shrink-0">{ICONS[t.type] || ICONS.info}</span>
            <p className="flex-1 text-sm leading-snug text-[var(--foreground)]">{t.message}</p>
            <button
              onClick={() => dismiss(t.id)}
              className="shrink-0 text-[var(--muted-foreground)] transition hover:text-[var(--foreground)]"
              aria-label="Dismiss"
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>')
  return ctx
}
