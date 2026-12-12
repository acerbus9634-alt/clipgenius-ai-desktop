import { useCallback, useEffect, useRef, useState } from 'react'
import { Captions, Loader2, RefreshCw, Search } from 'lucide-react'
import { apiGet } from '../lib/api.js'
import { formatTimecode } from '../lib/format.js'

/**
 * Word-level transcript panel.
 * GET /api/transcript/:id?words=1 — first call runs (cached) whisper transcription
 * server-side and can take a while, so the loading state says so explicitly.
 * Click a word to seek the playhead to it.
 */
export default function TranscriptPanel({ videoId, currentTime, onSeek }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [query, setQuery] = useState('')
  const activeRef = useRef(null)
  const listRef = useRef(null)

  const load = useCallback(() => {
    if (!videoId) return
    setLoading(true)
    setError(null)
    apiGet(`/api/transcript/${videoId}?words=1`)
      .then((r) => setData(r))
      .catch((err) => setError(err))
      .finally(() => setLoading(false))
  }, [videoId])

  useEffect(() => {
    setData(null)
    load()
  }, [load])

  const words = data?.words || []
  const segments = data?.segments || []

  // Which word is under the playhead? (words are time-sorted)
  let activeIdx = -1
  for (let i = 0; i < words.length; i += 1) {
    if (currentTime >= words[i].start && currentTime <= (words[i].end ?? Infinity)) {
      activeIdx = i
      break
    }
    if (words[i].start > currentTime) break
  }

  // keep the active word visible while playing
  useEffect(() => {
    if (activeIdx >= 0 && activeRef.current) {
      activeRef.current.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIdx])

  const q = query.trim().toLowerCase()
  const shown = q
    ? words.filter((w) => (w.word || w.text || '').toLowerCase().includes(q))
    : words

  /* ---------------- render ---------------- */
  if (loading) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <Loader2 size={22} className="animate-spin text-[var(--primary)]" />
        <p className="text-sm font-semibold">Transcribing audio…</p>
        <p className="text-[11px] leading-relaxed text-[var(--muted-foreground)]">
          First time for this video — whisper runs once, then word timestamps are cached
          in SQLite. Longer videos take longer.
        </p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm font-semibold text-[var(--danger)]">Transcription failed</p>
        <p className="text-[11px] text-[var(--muted-foreground)]">{error.message}</p>
        <button onClick={load} className="btn btn-ghost !text-xs">
          <RefreshCw size={13} /> Retry
        </button>
      </div>
    )
  }

  if (words.length === 0 && segments.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
        <Captions size={20} className="text-[var(--muted-foreground)]" />
        <p className="text-sm font-semibold">No speech detected</p>
        <p className="text-[11px] text-[var(--muted-foreground)]">
          This video has no audio or whisper found nothing to transcribe.
        </p>
        <button onClick={load} className="btn btn-ghost !text-xs">
          <RefreshCw size={13} /> Re-run
        </button>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* header */}
      <div className="shrink-0 space-y-2 border-b border-[var(--border)] px-3 py-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
            Transcript · {words.length || segments.length} {words.length ? 'words' : 'segments'}
          </span>
          <button
            onClick={load}
            className="text-[var(--muted-foreground)] transition hover:text-[var(--foreground)]"
            title="Re-run transcription"
            aria-label="Re-run transcription"
          >
            <RefreshCw size={12} />
          </button>
        </div>
        <div className="relative">
          <Search
            size={12}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]"
          />
          <input
            className="field !py-1 !pl-7 !text-xs"
            placeholder="Search words…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      {/* word / segment list */}
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5">
        {words.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {shown.map((w, i) => {
              const text = w.word || w.text || ''
              const globalIdx = words.indexOf(w)
              const active = globalIdx === activeIdx
              return (
                <button
                  key={`${w.start}-${i}`}
                  ref={active ? activeRef : null}
                  onClick={() => onSeek(w.start)}
                  className={`rounded px-1.5 py-0.5 text-[12px] leading-snug transition ${
                    active
                      ? 'bg-[var(--primary)] font-semibold text-white'
                      : 'bg-[var(--card-2)] text-[var(--foreground)] hover:bg-[var(--primary)]/20'
                  }`}
                  title={`${formatTimecode(w.start, true)} → ${formatTimecode(w.end ?? w.start, true)}`}
                >
                  {text}
                </button>
              )
            })}
            {shown.length === 0 && (
              <p className="text-[11px] text-[var(--muted-foreground)]">
                No words match “{query}”.
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            {segments.map((s, i) => (
              <button
                key={i}
                onClick={() => onSeek(s.start)}
                className="flex w-full items-start gap-2 rounded-md border border-[var(--border)] bg-[var(--card-2)] px-2 py-1.5 text-left transition hover:border-[var(--primary)]"
              >
                <span className="mono shrink-0 text-[10px] text-[var(--accent)]">
                  {formatTimecode(s.start, true)}
                </span>
                <span className="text-[12px] leading-snug">{s.text}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
