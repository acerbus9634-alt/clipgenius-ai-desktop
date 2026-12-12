import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  Captions,
  Check,
  Clapperboard,
  Download,
  Image as ImageIcon,
  Loader2,
  Palette,
  RectangleHorizontal,
  Sparkles,
  Wand2,
} from 'lucide-react'
import { apiGet, apiPost } from '../lib/api.js'
import { useDebouncedCallback } from '../lib/hooks.js'
import { clamp } from '../lib/format.js'
import { createEditState, setStatePath } from '../editor/state.js'
import PreviewStage from '../editor/PreviewStage.jsx'
import Timeline from '../editor/Timeline.jsx'
import PropertiesPanel from '../editor/PropertiesPanel.jsx'
import AiAssistant from '../editor/AiAssistant.jsx'
import TranscriptPanel from '../editor/TranscriptPanel.jsx'
import ExportModal from '../editor/ExportModal.jsx'
import { useToast } from '../components/Toasts.jsx'
import { Badge, ErrorState, Spinner } from '../components/ui.jsx'

const BG_PRESETS = [
  { mode: 'blur', label: 'Blur', icon: ImageIcon },
  { mode: 'color', label: 'Color', icon: Palette },
  { mode: 'image', label: 'Image', icon: ImageIcon },
  { mode: 'none', label: 'None', icon: RectangleHorizontal },
]

function SaveIndicator({ saveState }) {
  if (saveState === 'saving')
    return (
      <span className="flex items-center gap-1.5 text-xs text-[var(--muted-foreground)]">
        <Loader2 size={12} className="animate-spin" /> Saving…
      </span>
    )
  if (saveState === 'saved')
    return (
      <span className="flex items-center gap-1.5 text-xs text-[var(--success)]">
        <Check size={12} /> Saved
      </span>
    )
  if (saveState === 'error')
    return (
      <span className="flex items-center gap-1.5 text-xs text-[var(--danger)]">
        <AlertTriangle size={12} /> Not saved
      </span>
    )
  return <span className="text-xs text-[var(--muted-foreground)]">Autosave on</span>
}

export default function EditorPage() {
  const { videoId } = useParams()
  const [searchParams] = useSearchParams()
  const toast = useToast()

  const videoRef = useRef(null)
  const hydratedRef = useRef(false)

  const [state, setState] = useState(null)
  const [meta, setMeta] = useState(null)
  const [clip, setClip] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)

  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [tab, setTab] = useState('properties')
  const [saveState, setSaveState] = useState('idle')
  const [exportOpen, setExportOpen] = useState(false)

  const duration = meta?.duration || state?.source?.duration || 0
  // The backend stores uploads as "<video_id><ext>" (see metadata.safe_save);
  // `filename` in the API response is the ORIGINAL upload name, so only its
  // extension is reusable for building the media URL.
  const mediaUrl = meta
    ? `/media/uploads/${videoId}${
        (meta.filename.match(/\.[a-z0-9]+$/i) || ['.mp4'])[0].toLowerCase()
      }`
    : null

  /* ---------------- load project ---------------- */
  useEffect(() => {
    let alive = true
    setLoading(true)
    setLoadError(null)
    Promise.all([
      apiGet(`/api/video/${videoId}`),
      apiGet(`/api/clips/${videoId}`).catch(() => null),
    ])
      .then(([video, clips]) => {
        if (!alive) return
        const startParam = searchParams.get('start')
        const endParam = searchParams.get('end')
        const next = createEditState({
          videoId,
          // source.path stays empty: the backend resolves the absolute path
          // server-side from video_id (renderer.run_export falls back to DB).
          sourcePath: '',
          duration: video.duration || 0,
          trimStart: startParam != null ? Number(startParam) : null,
          trimEnd: endParam != null ? Number(endParam) : null,
        })
        setMeta(video)
        setState(next)
        hydratedRef.current = true

        const wanted = searchParams.get('clip')
        const found = clips?.clips?.find((c) => c.id === wanted)
        if (found) setClip(found)
      })
      .catch((err) => {
        if (alive) setLoadError(err)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [videoId]) // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- patch helpers ---------------- */
  const patch = useCallback((path, value) => {
    setState((prev) => (prev ? setStatePath(prev, path, value) : prev))
  }, [])

  const replaceState = useCallback((next) => {
    if (next) setState(next)
  }, [])

  /* ---------------- debounced persistence (500ms) ---------------- */
  // The contract describes POST /api/edit with the state as the raw body, while
  // the FastAPI build wraps it as { "state": … }. Send BOTH shapes in one object
  // (extra keys are ignored by either Pydantic model) so either works.
  const debouncedSave = useDebouncedCallback((payload) => {
    apiPost('/api/edit', { state: payload, ...payload })
      .then(() => setSaveState('saved'))
      .catch((err) => {
        setSaveState('error')
        toast.error(`Autosave failed: ${err.message}`)
      })
  }, 500)

  useEffect(() => {
    if (!hydratedRef.current || !state) return
    setSaveState('saving')
    debouncedSave(state)
  }, [state, debouncedSave])

  /* ---------------- playback ---------------- */
  const seek = useCallback(
    (t) => {
      const v = videoRef.current
      const clamped = clamp(t, 0, duration || 0)
      if (v) {
        try {
          v.currentTime = clamped
        } catch {
          /* metadata not ready */
        }
      }
      setCurrentTime(clamped)
    },
    [duration],
  )

  const togglePlay = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    if (v.paused) {
      v.play()
        .then(() => setPlaying(true))
        .catch(() => toast.warning('Playback was blocked by the browser.'))
    } else {
      v.pause()
      setPlaying(false)
    }
  }, [toast])

  const previewReady = !!(state && mediaUrl)

  // mirror play/pause events coming from the element itself
  useEffect(() => {
    if (!previewReady) return undefined
    const v = videoRef.current
    if (!v) return undefined
    const onPlay = () => setPlaying(true)
    const onPause = () => setPlaying(false)
    v.addEventListener('play', onPlay)
    v.addEventListener('pause', onPause)
    v.addEventListener('ended', onPause)
    return () => {
      v.removeEventListener('play', onPlay)
      v.removeEventListener('pause', onPause)
      v.removeEventListener('ended', onPause)
    }
  }, [previewReady, mediaUrl])

  // smooth playhead while playing (throttled to ~20fps)
  useEffect(() => {
    if (!playing) return undefined
    let raf = 0
    let last = 0
    const loop = (ts) => {
      const v = videoRef.current
      if (v && ts - last > 50) {
        last = ts
        setCurrentTime(v.currentTime)
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [playing])

  // apply speed / audio settings to the element
  useEffect(() => {
    const v = videoRef.current
    if (!v || !state) return
    v.playbackRate = state.filters.speed || 1
    v.muted = !!state.audio.muted
    v.volume = clamp(state.audio.original_gain ?? 1, 0, 1)
  }, [state, previewReady])

  useEffect(() => () => videoRef.current?.pause(), [])

  const patchAndToast = useCallback(
    (path, value, message) => {
      patch(path, value)
      if (message) toast.success(message)
    },
    [patch, toast],
  )

  const clipTag = useMemo(
    () =>
      clip
        ? `${clip.title} · ${clip.source_label || ''}`
        : searchParams.get('clip')
          ? 'Clip from generator'
          : null,
    [clip, searchParams],
  )

  /* ---------------- render ---------------- */
  if (loading) {
    return (
      <div className="flex h-[calc(100vh-3.5rem)] flex-col items-center justify-center gap-3">
        <Spinner size={26} className="text-[var(--primary)]" />
        <p className="text-sm text-[var(--muted-foreground)]">Loading editor workspace…</p>
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="mx-auto mt-10 max-w-lg">
        <ErrorState
          error={loadError}
          onRetry={() => window.location.reload()}
          title="Could not load this project"
        />
        <div className="mt-4 text-center">
          <Link to="/" className="text-sm text-[var(--muted-foreground)] underline">
            Back to dashboard
          </Link>
        </div>
      </div>
    )
  }

  if (!state) return null

  return (
    <div className="flex flex-col lg:h-[calc(100vh-3.5rem)]">
      {/* ================= header ================= */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--card)] px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to={`/generate/${videoId}`}
            className="text-[var(--muted-foreground)] transition hover:text-[var(--foreground)]"
            title="Back to clips"
          >
            <Clapperboard size={18} />
          </Link>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold" title={meta?.filename}>
              {meta?.filename || 'Untitled'}
            </p>
            <div className="flex items-center gap-2 text-[11px] text-[var(--muted-foreground)]">
              <SaveIndicator saveState={saveState} />
              {clipTag && <span className="truncate">· {clipTag}</span>}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Badge className="border-[var(--border)] bg-[var(--card-2)] text-[var(--muted-foreground)]">
            {state.aspect} · {state.quality}
          </Badge>
          <Link to={`/generate/${videoId}`} className="btn btn-ghost !py-1.5 !text-xs">
            <Wand2 size={13} /> Clips
          </Link>
          <button onClick={() => setExportOpen(true)} className="btn btn-primary !py-1.5 !text-xs">
            <Download size={13} /> Export
          </button>
        </div>
      </header>

      {/* ================= workspace ================= */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* ---------- LEFT: presets ---------- */}
        <aside className="max-h-[220px] shrink-0 overflow-y-auto border-b border-[var(--border)] bg-[var(--card)] p-4 lg:max-h-none lg:w-56 lg:border-b-0 lg:border-r">
          <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
            Aspect ratio
          </p>
          <div className="grid grid-cols-3 gap-1.5 lg:grid-cols-1">
            {['9:16', '16:9', '1:1'].map((a) => {
              const w = a === '9:16' ? 12 : a === '16:9' ? 22 : 17
              return (
                <button
                  key={a}
                  onClick={() => patchAndToast('aspect', a)}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                    state.aspect === a
                      ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)]'
                      : 'border-[var(--border)] bg-[var(--card-2)] text-[var(--muted-foreground)] hover:border-[var(--primary)]'
                  }`}
                >
                  <span
                    className="inline-block rounded-[2px] border border-current"
                    style={{ width: w, height: 14 }}
                  />
                  {a}
                </button>
              )
            })}
          </div>

          <p className="mb-2 mt-5 text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
            Background
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {BG_PRESETS.map(({ mode, label }) => (
              <button
                key={mode}
                onClick={() => patchAndToast('background', { ...state.background, mode })}
                className={`rounded-lg border px-2 py-2 text-[11px] font-semibold capitalize transition ${
                  state.background.mode === mode
                    ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--card-2)] text-[var(--muted-foreground)] hover:border-[var(--accent)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {(state.background.mode === 'blur' || state.background.mode === 'image') && (
            <div className="mt-3">
              <div className="mb-1 flex justify-between text-[11px] text-[var(--muted-foreground)]">
                <span>Blur</span>
                <span className="mono text-[var(--accent)]">{state.background.blur}px</span>
              </div>
              <input
                type="range"
                min={0}
                max={64}
                step={1}
                value={state.background.blur}
                onChange={(e) => patch('background', { ...state.background, blur: Number(e.target.value) })}
              />
            </div>
          )}
          {state.background.mode === 'color' && (
            <div className="mt-3 flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted-foreground)]">Color</span>
              <input
                type="color"
                value={state.background.color}
                onChange={(e) => patch('background', { ...state.background, color: e.target.value })}
                className="h-7 w-12 cursor-pointer rounded border border-[var(--border)] bg-transparent"
              />
            </div>
          )}

          <p className="mb-2 mt-5 text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
            Quality
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {['720p', '1080p'].map((q) => (
              <button
                key={q}
                onClick={() => patchAndToast('quality', q)}
                className={`rounded-lg border px-2 py-2 text-xs font-semibold transition ${
                  state.quality === q
                    ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)]'
                    : 'border-[var(--border)] bg-[var(--card-2)] text-[var(--muted-foreground)] hover:border-[var(--primary)]'
                }`}
              >
                {q}
              </button>
            ))}
          </div>

          <div className="mt-5 rounded-lg border border-[var(--border)] bg-[var(--card-2)] p-2.5 text-[11px] leading-relaxed text-[var(--muted-foreground)]">
            <Sparkles size={11} className="mb-1 text-[var(--primary)]" />
            Edits are non-destructive: the source file is never modified. State is POSTed to{' '}
            <span className="mono text-[var(--code-foreground)]">/api/edit</span> 500ms after you stop
            changing things.
          </div>
        </aside>

        {/* ---------- CENTER: preview + timeline ---------- */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* definite height below lg so the aspect-ratio viewport can never
              feed its own measured size back into the container height */}
          <div className="flex h-[420px] min-h-0 flex-col bg-[var(--background)] lg:h-auto lg:min-h-0 lg:flex-1">
            <PreviewStage
              state={state}
              mediaUrl={mediaUrl}
              videoRef={videoRef}
              currentTime={currentTime}
              playing={playing}
              duration={duration}
              onTogglePlay={togglePlay}
              onSeek={seek}
              onTimeUpdate={(e) => setCurrentTime(e.target.currentTime)}
            />
          </div>
          <Timeline
            state={state}
            patch={patch}
            duration={duration}
            currentTime={currentTime}
            onSeek={seek}
            videoId={videoId}
          />
        </div>

        {/* ---------- RIGHT: properties / AI ---------- */}
        <aside className="flex min-h-[420px] shrink-0 flex-col border-t border-[var(--border)] bg-[var(--card)] lg:min-h-0 lg:w-80 lg:border-l lg:border-t-0">
          <div className="flex shrink-0 border-b border-[var(--border)]">
            {[
              ['properties', 'Properties', Palette],
              ['transcript', 'Transcript', Captions],
              ['ai', 'AI', Sparkles],
            ].map(([id, label, Icon]) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`flex flex-1 items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold transition ${
                  tab === id
                    ? 'border-b-2 border-[var(--primary)] text-[var(--foreground)]'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                <Icon size={13} /> {label}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1">
            {tab === 'properties' ? (
              <PropertiesPanel state={state} patch={patch} currentTime={currentTime} />
            ) : tab === 'transcript' ? (
              <TranscriptPanel videoId={videoId} currentTime={currentTime} onSeek={seek} />
            ) : (
              <AiAssistant state={state} clip={clip} onApplyState={replaceState} />
            )}
          </div>
        </aside>
      </div>

      <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} state={state} />
    </div>
  )
}
