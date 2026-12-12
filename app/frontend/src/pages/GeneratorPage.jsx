import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  Clock,
  Edit3,
  Play,
  RefreshCw,
  Sparkles,
  Wand2,
} from 'lucide-react'
import { apiGet, apiPost } from '../lib/api.js'
import { usePoll } from '../lib/hooks.js'
import { formatDuration, platformStyle } from '../lib/format.js'
import { useToast } from '../components/Toasts.jsx'
import {
  Badge,
  EmptyState,
  ErrorState,
  ProgressBar,
  Skeleton,
  Spinner,
} from '../components/ui.jsx'

const DURATIONS = [15, 30, 45, 60]

function ClipCard({ clip, videoId, onRegenerate, busy }) {
  const navigate = useNavigate()
  const videoRef = useRef(null)
  const [previewing, setPreviewing] = useState(false)

  const scorePct = Math.round((clip.score ?? 0) * 100)

  const openInEditor = () => {
    const qs = new URLSearchParams({ clip: clip.id, start: String(clip.start), end: String(clip.end) })
    navigate(`/editor/${videoId}?${qs.toString()}`)
  }

  const togglePreview = () => {
    const el = videoRef.current
    if (!el) return
    if (el.paused) {
      el.play()
        .then(() => setPreviewing(true))
        .catch(() => setPreviewing(false))
    } else {
      el.pause()
      setPreviewing(false)
    }
  }

  return (
    <article className="panel animate-fade-in group overflow-hidden transition hover:border-[var(--primary)]/50">
      {/* video preview */}
      <div className="relative aspect-video bg-black">
        <video
          ref={videoRef}
          src={clip.video_url}
          poster={clip.thumbnail_url}
          preload="metadata"
          controls={previewing}
          playsInline
          className="h-full w-full object-contain"
          onPlay={() => setPreviewing(true)}
          onPause={() => setPreviewing(false)}
          onEnded={() => setPreviewing(false)}
        />
        {!previewing && (
          <button
            onClick={togglePreview}
            className="absolute inset-0 flex items-center justify-center bg-black/30 transition hover:bg-black/45"
            aria-label="Preview clip"
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--primary)] shadow-lg shadow-[var(--primary)]/40 transition group-hover:scale-110">
              <Play size={20} className="ml-0.5 text-white" fill="white" />
            </span>
          </button>
        )}
        <span className="absolute right-2 top-2 flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] font-medium text-white backdrop-blur">
          <Clock size={11} /> {formatDuration(clip.duration)}
        </span>
      </div>

      <div className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-semibold leading-snug">{clip.title}</h3>
          <Badge className={platformStyle(clip.suggested_platform)}>
            {clip.suggested_platform || 'Social'}
          </Badge>
        </div>

        <div className="mono flex items-center gap-2 text-[11px] text-[var(--muted-foreground)]">
          <span>{formatDuration(clip.start)}</span>
          <span className="text-[var(--accent)]">→</span>
          <span>{formatDuration(clip.end)}</span>
        </div>

        {/* score bar */}
        <div>
          <div className="mb-1 flex items-center justify-between text-[11px]">
            <span className="text-[var(--muted-foreground)]">Highlight score</span>
            <span className="mono font-semibold text-[var(--accent)]">{scorePct}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-[var(--card-2)]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[var(--primary)] to-[var(--accent)] transition-[width] duration-700"
              style={{ width: `${scorePct}%` }}
            />
          </div>
        </div>

        {clip.highlight_reason && (
          <p className="flex items-start gap-1.5 rounded-lg bg-[var(--card-2)] px-2.5 py-2 text-xs leading-snug text-[var(--muted-foreground)]">
            <Sparkles size={13} className="mt-0.5 shrink-0 text-[var(--primary)]" />
            {clip.highlight_reason}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <Badge className="border-[var(--border)] bg-[var(--card-2)] text-[var(--muted-foreground)]">
            {clip.source_label || 'Heuristic Fallback'}
          </Badge>
        </div>

        <div className="flex flex-wrap gap-2 border-t border-[var(--border)] pt-3">
          <button onClick={togglePreview} className="btn btn-ghost flex-1 !py-1.5 text-xs">
            <Play size={13} /> Preview
          </button>
          <button onClick={openInEditor} className="btn btn-primary flex-1 !py-1.5 text-xs">
            <Edit3 size={13} /> Open in Editor
          </button>
          <button
            onClick={() => onRegenerate(clip)}
            disabled={busy}
            className="btn btn-accent w-full !py-1.5 text-xs"
            title="Re-run generation with a different target duration"
          >
            {busy ? <Spinner size={13} /> : <RefreshCw size={13} />} Regenerate clip
          </button>
        </div>
      </div>
    </article>
  )
}

export default function GeneratorPage() {
  const { videoId } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()

  const [video, setVideo] = useState(null)
  const [videoError, setVideoError] = useState(null)
  const [videoLoading, setVideoLoading] = useState(true)

  const [targetDuration, setTargetDuration] = useState(
    () => Number(searchParams.get('duration')) || 30,
  )
  const [jobId, setJobId] = useState(null)
  const [starting, setStarting] = useState(false)
  const [actionError, setActionError] = useState(null)
  const [clips, setClips] = useState(null)
  const [clipsLoading, setClipsLoading] = useState(true)
  const [generating, setGenerating] = useState(false)

  /* ---------- load video meta ---------- */
  const loadVideo = useCallback(() => {
    setVideoLoading(true)
    apiGet(`/api/video/${videoId}`)
      .then((v) => setVideo(v))
      .catch((e) => setVideoError(e))
      .finally(() => setVideoLoading(false))
  }, [videoId])

  const loadClips = useCallback(() => {
    setClipsLoading(true)
    apiGet(`/api/clips/${videoId}`)
      .then((d) => setClips(d))
      .catch(() => setClips(null)) // no clips yet is not an error
      .finally(() => setClipsLoading(false))
  }, [videoId])

  useEffect(() => {
    loadVideo()
    loadClips()
  }, [loadVideo, loadClips])

  /* ---------- job polling (1.5s) ---------- */
  const { data: job, polling } = usePoll(jobId ? `/api/jobs/${jobId}` : null, {
    interval: 1500,
    shouldStop: (j) => j?.status === 'done' || j?.status === 'error',
    onTick: (j) => {
      if (j?.status === 'done') {
        toast.success('Clips are ready!')
        setJobId(null)
        setGenerating(false)
        loadClips()
      } else if (j?.status === 'error') {
        toast.error(j.message || 'Generation failed')
        setJobId(null)
        setGenerating(false)
        setActionError(j.message || 'Generation failed')
      }
    },
  })

  const startAnalysis = useCallback(
    async (duration) => {
      setStarting(true)
      setActionError(null)
      try {
        const res = await apiPost(`/api/analyze/${videoId}`, { target_duration: duration })
        setGenerating(true)
        setJobId(res.job_id)
        toast.info('Analysis started — transcribing, scoring and cutting clips.')
      } catch (err) {
        setActionError(err.message)
        toast.error(err.message)
      } finally {
        setStarting(false)
      }
    },
    [videoId, toast],
  )

  const regenerate = useCallback(
    async (duration) => {
      setStarting(true)
      setActionError(null)
      try {
        const res = await apiPost(`/api/generate-clips/${videoId}`, { target_duration: duration })
        setGenerating(true)
        setJobId(res.job_id)
        toast.info(`Regenerating clips at ${duration}s…`)
      } catch (err) {
        setActionError(err.message)
        toast.error(err.message)
      } finally {
        setStarting(false)
      }
    },
    [videoId, toast],
  )

  const jobActive = generating || polling || !!jobId
  const jobStage = job?.stage || (job?.status === 'queued' ? 'Waiting in queue…' : 'Working…')
  const clipList = clips?.clips || []

  return (
    <div className="animate-fade-in space-y-6">
      {/* ---------- Header ---------- */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link to="/" className="text-xs text-[var(--muted-foreground)] transition hover:text-[var(--foreground)]">
            ← Dashboard
          </Link>
          <h1 className="mt-1 truncate text-2xl font-bold tracking-tight" title={video?.filename}>
            {videoLoading ? <Skeleton className="h-8 w-64" /> : video?.filename || 'Generate clips'}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--muted-foreground)]">
            {!videoLoading && video && (
              <>
                <Badge className="border-[var(--border)] bg-[var(--card-2)]">
                  {formatDuration(video.duration)}
                </Badge>
                <Badge className="border-[var(--border)] bg-[var(--card-2)]">
                  {video.width}×{video.height}
                </Badge>
                <Badge
                  className={
                    video.status === 'ready' || video.status === 'done'
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  }
                >
                  {video.status}
                </Badge>
              </>
            )}
          </div>
        </div>
        <button
          onClick={() => navigate(`/editor/${videoId}`)}
          className="btn btn-ghost"
          disabled={!video}
        >
          <Clapperboard size={15} /> Open editor
        </button>
      </div>

      {videoError && (
        <ErrorState error={videoError} onRetry={loadVideo} title="Could not load this video" />
      )}

      {/* ---------- Controls ---------- */}
      <section className="panel p-5">
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div>
            <h2 className="font-semibold">Target clip length</h2>
            <p className="mt-0.5 text-sm text-[var(--muted-foreground)]">
              The AI ranks the strongest {targetDuration}s windows in your video.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {DURATIONS.map((d) => (
              <button
                key={d}
                onClick={() => setTargetDuration(d)}
                disabled={jobActive}
                className={`rounded-lg border px-4 py-2 text-sm font-semibold transition ${
                  targetDuration === d
                    ? 'border-[var(--primary)] bg-[var(--primary)] text-white shadow-lg shadow-[var(--primary)]/30'
                    : 'border-[var(--border)] bg-[var(--card-2)] text-[var(--muted-foreground)] hover:border-[var(--primary)] hover:text-[var(--foreground)]'
                } disabled:opacity-50`}
              >
                {d}s
              </button>
            ))}
          </div>
          <button
            onClick={() => (clipList.length > 0 ? regenerate(targetDuration) : startAnalysis(targetDuration))}
            disabled={starting || jobActive}
            className="btn btn-primary"
          >
            {starting || jobActive ? <Spinner /> : <Wand2 size={16} />}
            {clipList.length > 0 ? `Regenerate at ${targetDuration}s` : 'Generate clips'}
          </button>
        </div>

        {actionError && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            <AlertTriangle size={14} /> {actionError}
          </div>
        )}

        {/* ---------- Job progress ---------- */}
        {jobActive && (
          <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--card-2)] p-4">
            <div className="mb-2 flex items-center gap-2 text-sm">
              <span className="live-dot h-2 w-2 rounded-full bg-[var(--accent)]" />
              <span className="font-medium">{jobStage}</span>
            </div>
            <ProgressBar
              value={job?.progress ?? 0}
              label={
                job?.status === 'queued'
                  ? 'Queued'
                  : job?.status === 'running'
                    ? 'Generating'
                    : 'Finishing up'
              }
              sublabel={job?.message || undefined}
            />
            <p className="mt-2 text-xs text-[var(--muted-foreground)]">
              Polling job status every 1.5s — you can keep this tab open.
            </p>
          </div>
        )}
      </section>

      {/* ---------- Clips ---------- */}
      <section>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">Ranked clips</h2>
            <p className="mt-0.5 text-sm text-[var(--muted-foreground)]">
              {clips
                ? `${clipList.length} clip${clipList.length === 1 ? '' : 's'} · ${
                    clips.analysis_mode === 'gemini' ? 'Gemini Transcript Analysis' : 'Heuristic Fallback'
                  } · ${clips.target_duration}s target`
                : 'Analysis results will appear here'}
            </p>
          </div>
          {clipList.length > 0 && (
            <button onClick={loadClips} className="btn btn-ghost">
              <RefreshCw size={14} /> Refresh
            </button>
          )}
        </div>

        {clipsLoading ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="panel overflow-hidden">
                <div className="skeleton aspect-video w-full rounded-none" />
                <div className="space-y-2 p-4">
                  <div className="skeleton h-4 w-3/4" />
                  <div className="skeleton h-3 w-full" />
                  <div className="skeleton h-6 w-full" />
                </div>
              </div>
            ))}
          </div>
        ) : clipList.length === 0 ? (
          <EmptyState
            icon={Wand2}
            title={jobActive ? 'Generation in progress…' : 'No clips yet'}
            description={
              jobActive
                ? 'Transcribing audio, detecting scenes and scoring highlights.'
                : 'Run the analysis to let ClipGenius find the best moments in this video.'
            }
            action={
              !jobActive ? (
                <button onClick={() => startAnalysis(targetDuration)} className="btn btn-primary">
                  <Sparkles size={15} /> Analyze at {targetDuration}s
                </button>
              ) : null
            }
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {clipList.map((clip) => (
              <ClipCard
                key={clip.id}
                clip={clip}
                videoId={videoId}
                busy={jobActive}
                onRegenerate={() => regenerate(targetDuration)}
              />
            ))}
          </div>
        )}
      </section>

      {clips && clipList.length > 0 && (
        <div className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
          <CheckCircle2 size={13} className="text-[var(--success)]" />
          Tip: open a clip in the editor to reframe it, add captions and export for TikTok.
        </div>
      )}
    </div>
  )
}
