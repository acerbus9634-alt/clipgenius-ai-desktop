import { useEffect, useRef, useState } from 'react'
import { Magnet, Plus, Scissors, Trash2, Type, X } from 'lucide-react'
import { clamp, formatTimecode } from '../lib/format.js'
import { apiGet } from '../lib/api.js'
import { TRACK_KEYS, moveKeyframe } from './keyframes.js'

/**
 * Multi-track timeline:
 *  - top row: trim handles (trim.start / trim.end) + non-destructive segments
 *  - second row: text overlay blocks (move + resize)
 *  - third row: detected beat markers (BPM badge + optional beat snapping)
 *  - fourth row: keyframe diamonds per animated track (drag to retime)
 *  - playhead synced with the video currentTime (two-way)
 */
export default function Timeline({ state, patch, duration, currentTime, onSeek, videoId }) {
  const trackRef = useRef(null)
  const { trim, segments, text_overlays } = state
  const safeDuration = duration > 0 ? duration : 1

  /* ---------- beats (cached server-side, fetched once per video) ---------- */
  const [beats, setBeats] = useState(null) // { beats: [t…], bpm } | null
  const [beatsLoading, setBeatsLoading] = useState(false)
  const [beatSnap, setBeatSnap] = useState(false)

  useEffect(() => {
    if (!videoId) return undefined
    let alive = true
    setBeatsLoading(true)
    apiGet(`/api/beats/${videoId}`)
      .then((r) => {
        if (alive) setBeats({ beats: r.beats || [], bpm: r.bpm || 0 })
      })
      .catch(() => {
        /* beat detection unavailable — row just stays empty */
      })
      .finally(() => {
        if (alive) setBeatsLoading(false)
      })
    return () => {
      alive = false
    }
  }, [videoId])

  const beatList = beats?.beats || []
  const snapToBeat = (t) => {
    if (!beatSnap || beatList.length === 0) return t
    let best = t
    let bestDist = Infinity
    for (const b of beatList) {
      const d = Math.abs(b - t)
      if (d < bestDist) {
        bestDist = d
        best = b
      }
    }
    return bestDist <= 0.3 ? best : t
  }

  const timeAt = (clientX) => {
    const el = trackRef.current
    if (!el) return 0
    const r = el.getBoundingClientRect()
    if (r.width <= 0) return 0
    const raw = clamp(((clientX - r.left) / r.width) * safeDuration, 0, safeDuration)
    return clamp(snapToBeat(raw), 0, safeDuration)
  }

  /** Generic pointer-drag helper bound to the track width. */
  const beginDrag = (e, onMove, { snap = true } = {}) => {
    if (!trackRef.current) return
    e.preventDefault()
    e.stopPropagation()
    const move = (ev) => {
      const el = trackRef.current
      if (!el) return
      const r = el.getBoundingClientRect()
      if (r.width <= 0) return
      const raw = clamp(((ev.clientX - r.left) / r.width) * safeDuration, 0, safeDuration)
      onMove(snap ? clamp(snapToBeat(raw), 0, safeDuration) : raw, ev)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    move(e.nativeEvent || e)
  }

  const pct = (t) => `${(t / safeDuration) * 100}%`

  /* ---------- segment handlers ---------- */
  const moveSegment = (idx, nextStart) => {
    const seg = segments[idx]
    const len = seg.end - seg.start
    const start = clamp(nextStart, 0, safeDuration - len)
    const next = segments.slice()
    next[idx] = { start, end: start + len }
    patch('segments', next)
  }
  const resizeSegment = (idx, edge, t) => {
    const next = segments.slice()
    const seg = { ...next[idx] }
    if (edge === 'start') seg.start = clamp(t, 0, seg.end - 0.5)
    else seg.end = clamp(t, seg.start + 0.5, safeDuration)
    next[idx] = seg
    patch('segments', next)
  }
  const addSegment = () => {
    const start = clamp(currentTime, 0, Math.max(0, safeDuration - 1))
    patch('segments', [...segments, { start, end: Math.min(safeDuration, start + 10) }])
  }
  const removeSegment = (idx) => {
    if (segments.length <= 1) return
    patch('segments', segments.filter((_, i) => i !== idx))
  }

  /* ---------- overlay handlers ---------- */
  const moveOverlay = (id, nextStart) => {
    const ov = text_overlays.find((o) => o.id === id)
    if (!ov) return
    const len = (ov.end ?? 0) - (ov.start ?? 0)
    const start = clamp(nextStart, 0, Math.max(0, safeDuration - len))
    patch(
      'text_overlays',
      text_overlays.map((o) => (o.id === id ? { ...o, start, end: start + len } : o)),
    )
  }
  const resizeOverlay = (id, edge, t) => {
    patch(
      'text_overlays',
      text_overlays.map((o) => {
        if (o.id !== id) return o
        if (edge === 'start') {
          const start = clamp(t, 0, (o.end ?? 0) - 0.5)
          return { ...o, start }
        }
        const end = clamp(t, (o.start ?? 0) + 0.5, safeDuration)
        return { ...o, end }
      }),
    )
  }

  /* ---------- keyframe handlers ---------- */
  const dragKeyframe = (key, fromT, nextT) => {
    patch('keyframes', moveKeyframe(state, key, fromT, nextT))
  }

  /* ---------- ruler ticks ---------- */
  const tickCount = 8
  const rawStep = safeDuration / tickCount
  const stepCandidates = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
  const step = stepCandidates.find((s) => s >= rawStep) || 600
  const ticks = []
  for (let t = 0; t <= safeDuration + 0.001; t += step) ticks.push(t)

  const trimLen = Math.max(0, trim.end - trim.start)

  return (
    <div className="flex h-[248px] shrink-0 flex-col border-t border-[var(--border)] bg-[var(--card)]">
      {/* toolbar */}
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
            Timeline
          </span>
          <span className="mono rounded border border-[var(--border)] px-1.5 py-0.5 text-[11px] text-[var(--accent)]">
            {formatTimecode(trimLen)} selected
          </span>
          {beats?.bpm > 0 && (
            <span
              className="mono rounded border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-1.5 py-0.5 text-[11px] text-[var(--accent)]"
              title={`${beatList.length} beats detected`}
            >
              {Math.round(beats.bpm)} BPM
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => setBeatSnap((v) => !v)}
            disabled={beatList.length === 0}
            className={`btn btn-ghost !px-2.5 !py-1 !text-xs ${beatSnap ? '!text-[var(--accent)]' : ''} disabled:opacity-40`}
            title={
              beatList.length
                ? 'Snap drags to the nearest beat marker'
                : 'No beats detected for this video'
            }
          >
            <Magnet size={12} /> Snap {beatSnap ? 'on' : 'off'}
          </button>
          <button onClick={addSegment} className="btn btn-ghost !px-2.5 !py-1 !text-xs" title="Add a non-destructive segment at the playhead">
            <Plus size={12} /> Segment
          </button>
          <button
            onClick={() => patch('segments', [{ start: trim.start, end: trim.end }])}
            className="btn btn-ghost !px-2.5 !py-1 !text-xs"
            title="Reset segments to the trimmed range"
          >
            <Scissors size={12} /> Reset to trim
          </button>
          <button
            onClick={() => {
              patch('text_overlays', [])
            }}
            className="btn btn-ghost !px-2.5 !py-1 !text-xs"
            title="Remove all text overlays"
          >
            <Trash2 size={12} /> Clear text
          </button>
        </div>
      </div>

      {/* track area */}
      <div
        ref={trackRef}
        className="relative min-h-0 flex-1 select-none py-2"
        onPointerDown={(e) => beginDrag(e, (t) => onSeek(t))}
      >
        {/* ruler */}
        <div className="relative mb-1.5 h-4">
          {ticks.map((t, i) => (
            <span
              key={t}
              className={`mono absolute top-0 text-[9px] text-[var(--muted-foreground)] ${
                i === 0 ? 'translate-x-0' : i === ticks.length - 1 ? '-translate-x-full' : '-translate-x-1/2'
              }`}
              style={{ left: pct(t) }}
            >
              {formatTimecode(t)}
            </span>
          ))}
        </div>

        {/* row 1 — trim + segments */}
        <div className="relative mb-1.5 h-11 overflow-hidden rounded-md border border-[var(--border)] bg-[var(--card-2)]">
          {/* dimmed regions outside the trim */}
          <div className="absolute inset-y-0 left-0 bg-black/55" style={{ width: pct(trim.start) }} />
          <div
            className="absolute inset-y-0 right-0 bg-black/55"
            style={{ width: `${((safeDuration - trim.end) / safeDuration) * 100}%` }}
          />
          {/* selected trim range */}
          <div
            className="absolute inset-y-0 border-x border-[var(--primary)] bg-[var(--primary)]/15"
            style={{ left: pct(trim.start), width: pct(trimLen) }}
          />

          {/* segment blocks */}
          {segments.map((seg, i) => (
            <div
              key={i}
              className="group absolute inset-y-1 rounded border border-[var(--accent)]/50 bg-[var(--accent)]/15"
              style={{ left: pct(seg.start), width: pct(Math.max(0, seg.end - seg.start)) }}
              onPointerDown={(e) => {
                e.stopPropagation()
                const startX = timeAt(e.clientX)
                const offset = startX - seg.start
                beginDrag(e, (t) => moveSegment(i, t - offset))
              }}
              title={`Segment ${i + 1}: ${formatTimecode(seg.start)} → ${formatTimecode(seg.end)}`}
            >
              <span className="mono pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 truncate px-1 text-center text-[9px] font-semibold text-[var(--accent)]">
                seg {i + 1}
              </span>
              {segments.length > 1 && (
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    removeSegment(i)
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="absolute -right-1.5 -top-1.5 hidden h-4 w-4 items-center justify-center rounded-full bg-[var(--danger)] text-black group-hover:flex"
                  aria-label="Remove segment"
                >
                  <X size={10} />
                </button>
              )}
              {/* resize handles */}
              <span
                className="absolute inset-y-0 left-0 w-1.5 cursor-col-resize bg-[var(--accent)]/70"
                onPointerDown={(e) => beginDrag(e, (t) => resizeSegment(i, 'start', t))}
              />
              <span
                className="absolute inset-y-0 right-0 w-1.5 cursor-col-resize bg-[var(--accent)]/70"
                onPointerDown={(e) => beginDrag(e, (t) => resizeSegment(i, 'end', t))}
              />
            </div>
          ))}

          {/* trim handles */}
          <div
            className="group absolute inset-y-0 z-20 w-3 -translate-x-1/2 cursor-col-ew-resize"
            style={{ left: pct(trim.start) }}
            onPointerDown={(e) =>
              beginDrag(e, (t) => patch('trim', { ...trim, start: clamp(t, 0, trim.end - 0.5) }))
            }
            title={`Trim start ${formatTimecode(trim.start)}`}
          >
            <span className="absolute inset-y-1 left-1/2 w-1 -translate-x-1/2 rounded bg-[var(--primary)] transition group-hover:w-1.5" />
            <span className="mono absolute -top-4 left-1/2 -translate-x-1/2 text-[9px] font-bold text-[var(--primary)]">
              IN
            </span>
          </div>
          <div
            className="group absolute inset-y-0 z-20 w-3 -translate-x-1/2 cursor-col-ew-resize"
            style={{ left: pct(trim.end) }}
            onPointerDown={(e) =>
              beginDrag(e, (t) => patch('trim', { ...trim, end: clamp(t, trim.start + 0.5, safeDuration) }))
            }
            title={`Trim end ${formatTimecode(trim.end)}`}
          >
            <span className="absolute inset-y-1 left-1/2 w-1 -translate-x-1/2 rounded bg-[var(--primary)] transition group-hover:w-1.5" />
            <span className="mono absolute -top-4 left-1/2 -translate-x-1/2 text-[9px] font-bold text-[var(--primary)]">
              OUT
            </span>
          </div>
        </div>

        {/* row 2 — text overlays */}
        <div className="relative h-9 rounded-md border border-[var(--border)] bg-[var(--card-2)]">
          <span className="mono absolute left-2 top-1/2 z-10 -translate-y-1/2 text-[9px] uppercase text-[var(--muted-foreground)]">
            <Type size={9} className="mr-1 inline" />
            text
          </span>
          {text_overlays.map((o) => {
            const start = o.start ?? 0
            const end = o.end ?? 0
            return (
              <div
                key={o.id}
                className="group absolute inset-y-1 cursor-grab rounded border border-[var(--primary)] bg-[var(--primary)]/25 transition hover:bg-[var(--primary)]/40"
                style={{
                  left: pct(start),
                  width: pct(Math.max(0.5, end - start)),
                }}
                onPointerDown={(e) => {
                  e.stopPropagation()
                  const offset = timeAt(e.clientX) - start
                  beginDrag(e, (t) => moveOverlay(o.id, t - offset))
                }}
                title={`${o.text} · ${formatTimecode(start)} → ${formatTimecode(end)}`}
              >
                <span className="pointer-events-none absolute inset-0 flex items-center justify-center truncate px-1 text-[10px] font-semibold">
                  {o.text}
                </span>
                <span
                  className="absolute inset-y-0 left-0 w-1.5 cursor-col-resize rounded-l bg-[var(--primary)]"
                  onPointerDown={(e) => beginDrag(e, (t) => resizeOverlay(o.id, 'start', t))}
                />
                <span
                  className="absolute inset-y-0 right-0 w-1.5 cursor-col-resize rounded-r bg-[var(--primary)]"
                  onPointerDown={(e) => beginDrag(e, (t) => resizeOverlay(o.id, 'end', t))}
                />
              </div>
            )
          })}
        </div>

        {/* row 3 — beat markers */}
        <div className="relative mb-1.5 h-6 overflow-hidden rounded-md border border-[var(--border)] bg-[var(--card-2)]">
          <span className="mono absolute left-2 top-1/2 z-10 -translate-y-1/2 text-[9px] uppercase text-[var(--muted-foreground)]">
            beats
          </span>
          {beatsLoading && (
            <span className="absolute left-14 top-1/2 -translate-y-1/2 text-[9px] text-[var(--muted-foreground)]">
              detecting…
            </span>
          )}
          {!beatsLoading && beatList.length === 0 && (
            <span className="absolute left-14 top-1/2 -translate-y-1/2 text-[9px] text-[var(--muted-foreground)]">
              no beats
            </span>
          )}
          {beatList.map((b, i) => (
            <div
              key={`${b}-${i}`}
              className="absolute inset-y-0 w-px bg-[var(--accent)]/55"
              style={{ left: pct(b) }}
              title={`Beat ${i + 1} · ${formatTimecode(b)}`}
            />
          ))}
          {/* beat dots along the bottom for dense markers */}
          {beatList.map((b, i) => (
            <div
              key={`d-${b}-${i}`}
              className="absolute bottom-0.5 h-1 w-1 -translate-x-1/2 rounded-full bg-[var(--accent)]"
              style={{ left: pct(b) }}
            />
          ))}
        </div>

        {/* row 4 — keyframes */}
        <div className="relative h-7 overflow-hidden rounded-md border border-[var(--border)] bg-[var(--card-2)]">
          <span className="mono absolute left-2 top-1/2 z-10 -translate-y-1/2 text-[9px] uppercase text-[var(--muted-foreground)]">
            anim
          </span>
          {TRACK_KEYS.every((tr) => !(state.keyframes?.[tr.key] || []).length) && (
            <span className="absolute left-12 top-1/2 -translate-y-1/2 text-[9px] text-[var(--muted-foreground)]">
              no keyframes — add them in Properties ▸ Transform
            </span>
          )}
          {TRACK_KEYS.map((tr) =>
            (state.keyframes?.[tr.key] || []).map((kf) => (
              <div
                key={`${tr.key}@${kf.t}`}
                className="group absolute top-1/2 z-10 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 cursor-grab rounded-[1px] border border-black/40 active:cursor-grabbing"
                style={{ left: pct(kf.t), backgroundColor: tr.color }}
                title={`${tr.label} = ${kf.v} @ ${formatTimecode(kf.t)} (${kf.ease}) — drag to retime, click to seek`}
                onPointerDown={(e) => {
                  e.stopPropagation()
                  onSeek(kf.t)
                  const fromT = kf.t
                  beginDrag(e, (t) => dragKeyframe(tr.key, fromT, t), { snap: false })
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation()
                  onSeek(kf.t)
                }}
              />
            )),
          )}
        </div>

        {/* playhead */}
        <div
          className="pointer-events-none absolute inset-y-0 z-30 -translate-x-1/2"
          style={{ left: pct(currentTime) }}
        >
          <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-[var(--accent)]" />
          <div className="absolute -top-0.5 left-1/2 h-2.5 w-2.5 -translate-x-1/2 rotate-45 rounded-[2px] bg-[var(--accent)] shadow" />
        </div>
      </div>
    </div>
  )
}
