import { useRef, useState } from 'react'
import { AlertCircle, Check, Lightbulb, Send, Sparkles, Wand2 } from 'lucide-react'
import { apiPost } from '../lib/api.js'
import { useToast } from '../components/Toasts.jsx'
import { Badge, Spinner } from '../components/ui.jsx'

/**
 * AI Assistant tab — suggestions (problem / recommendation / reason / apply)
 * plus a rule-based chat that can mutate the edit state.
 */
export default function AiAssistant({ state, clip, onApplyState }) {
  const toast = useToast()
  const chatEndRef = useRef(null)

  const [suggestions, setSuggestions] = useState([])
  const [loadingSuggestions, setLoadingSuggestions] = useState(false)
  const [applyingId, setApplyingId] = useState(null)
  const [appliedIds, setAppliedIds] = useState([])
  const [error, setError] = useState(null)

  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      text: 'Hi! I can edit this project for you — try “make background blurred”, “convert to 9:16”, “add bold subtitles” or “export at 720p”.',
    },
  ])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)

  const fetchSuggestions = async () => {
    setLoadingSuggestions(true)
    setError(null)
    try {
      const res = await apiPost('/api/ai-suggestions', { state, clip: clip || null })
      setSuggestions(res.suggestions || [])
      if (!res.suggestions?.length) toast.info('No suggestions for this edit — nice work!')
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    } finally {
      setLoadingSuggestions(false)
    }
  }

  const applySuggestion = async (sug) => {
    if (!sug.mutation) {
      toast.warning('This suggestion has no auto-applicable change.')
      return
    }
    setApplyingId(sug.id)
    try {
      const res = await apiPost('/api/apply-suggestion', { state, mutation: sug.mutation })
      if (res.state) onApplyState(res.state)
      setAppliedIds((ids) => [...ids, sug.id])
      toast.success(`Applied: ${sug.recommendation}`)
    } catch (err) {
      toast.error(err.message)
    } finally {
      setApplyingId(null)
    }
  }

  const sendChat = async () => {
    const message = input.trim()
    if (!message || sending) return
    setInput('')
    setMessages((m) => [...m, { role: 'user', text: message }])
    setSending(true)
    try {
      const res = await apiPost('/api/ai-chat', { state, message })
      if (res.state) onApplyState(res.state)
      setMessages((m) => [...m, { role: 'assistant', text: res.reply || 'Done.' }])
    } catch (err) {
      setMessages((m) => [
        ...m,
        { role: 'assistant', text: `Sorry — ${err.message}` },
      ])
      toast.error(err.message)
    } finally {
      setSending(false)
      setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50)
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {/* ---------- suggestions ---------- */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--card-2)] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
              <Lightbulb size={13} className="text-[var(--warning)]" /> AI review
            </span>
            <button onClick={fetchSuggestions} disabled={loadingSuggestions} className="btn btn-accent !px-2.5 !py-1 !text-xs">
              {loadingSuggestions ? <Spinner size={12} /> : <Sparkles size={12} />}
              {suggestions.length ? 'Refresh' : 'Analyze edit'}
            </button>
          </div>
          <p className="mt-1.5 text-[11px] leading-snug text-[var(--muted-foreground)]">
            Sends the current state + clip context to <span className="mono text-[var(--code-foreground)]">/api/ai-suggestions</span>.
          </p>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            <AlertCircle size={13} className="mt-0.5 shrink-0" /> {error}
          </div>
        )}

        {loadingSuggestions && (
          <div className="space-y-2">
            {[0, 1].map((i) => (
              <div key={i} className="skeleton h-24 w-full" />
            ))}
          </div>
        )}

        {suggestions.map((sug) => {
          const applied = appliedIds.includes(sug.id)
          return (
            <div
              key={sug.id}
              className={`rounded-xl border p-3 transition ${
                applied ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-[var(--border)] bg-[var(--card-2)]'
              }`}
            >
              <div className="mb-1.5 flex items-start justify-between gap-2">
                <p className="text-sm font-semibold leading-snug">{sug.problem}</p>
                {applied && (
                  <Badge className="border-emerald-500/40 bg-emerald-500/10 text-emerald-300">
                    <Check size={10} /> Applied
                  </Badge>
                )}
              </div>
              <p className="text-xs leading-snug text-[var(--foreground)]">
                <span className="font-semibold text-[var(--accent)]">→ </span>
                {sug.recommendation}
              </p>
              {sug.reason && (
                <p className="mt-1.5 text-[11px] leading-snug text-[var(--muted-foreground)]">
                  Why: {sug.reason}
                </p>
              )}
              {sug.mutation && (
                <div className="mt-2 flex items-center gap-2">
                  <button
                    onClick={() => applySuggestion(sug)}
                    disabled={applyingId === sug.id || applied}
                    className="btn btn-primary !px-3 !py-1 !text-xs"
                  >
                    {applyingId === sug.id ? <Spinner size={12} /> : <Wand2 size={12} />}
                    {applied ? 'Applied' : 'Apply'}
                  </button>
                  <span className="mono truncate text-[10px] text-[var(--muted-foreground)]">
                    {sug.mutation.op}
                  </span>
                </div>
              )}
            </div>
          )
        })}

        {/* ---------- chat ---------- */}
        <div className="space-y-2 pt-1">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
            Edit by chat
          </span>
          <div className="space-y-2">
            {messages.map((m, i) => (
              <div
                key={i}
                className={`max-w-[92%] rounded-xl px-3 py-2 text-xs leading-relaxed ${
                  m.role === 'user'
                    ? 'ml-auto bg-[var(--primary)] text-white'
                    : 'border border-[var(--border)] bg-[var(--card-2)] text-[var(--foreground)]'
                }`}
              >
                {m.text}
              </div>
            ))}
            {sending && (
              <div className="flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card-2)] px-3 py-2 text-xs text-[var(--muted-foreground)]">
                <Spinner size={12} /> thinking…
              </div>
            )}
            <div ref={chatEndRef} />
          </div>
        </div>
      </div>

      <div className="border-t border-[var(--border)] p-3">
        <div className="flex gap-2">
          <input
            className="field"
            placeholder="make background blurred…"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') sendChat()
            }}
          />
          <button onClick={sendChat} disabled={sending || !input.trim()} className="btn btn-primary !px-3">
            {sending ? <Spinner size={14} /> : <Send size={14} />}
          </button>
        </div>
        <p className="mt-1.5 text-[10px] text-[var(--muted-foreground)]">
          Offline-friendly rule parser — the backend applies the change and returns a new state.
        </p>
      </div>
    </div>
  )
}
