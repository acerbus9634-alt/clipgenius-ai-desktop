import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  ArrowRight,
  Clock,
  Film,
  Layers,
  Plus,
  Sparkles,
  TrendingUp,
  Video,
} from 'lucide-react'
import { apiGet } from '../lib/api.js'
import { useAsync } from '../lib/hooks.js'
import { formatDuration, formatDate } from '../lib/format.js'
import {
  Badge,
  EmptyState,
  ErrorState,
  SectionHeading,
  Skeleton,
  SkeletonGrid,
} from '../components/ui.jsx'

function HealthBadge() {
  const [health, setHealth] = useState(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    const load = () =>
      apiGet('/api/health')
        .then((h) => alive && (setHealth(h), setFailed(false)))
        .catch(() => alive && setFailed(true))
    load()
    const t = setInterval(load, 30000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])

  if (failed) {
    return (
      <Badge className="border-red-500/40 bg-red-500/10 text-red-300">
        <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
        Backend offline
      </Badge>
    )
  }
  if (!health) {
    return (
      <Badge className="border-[var(--border)] bg-[var(--card-2)] text-[var(--muted-foreground)]">
        <Skeleton className="h-2 w-2 rounded-full" /> Checking backend…
      </Badge>
    )
  }

  const gemini = health.ai_mode === 'gemini'
  return (
    <Badge
      className={
        gemini
          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
          : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
      }
      title={`version ${health.version} · ffmpeg ${health.ffmpeg ? '✓' : '✗'} · whisper ${
        health.whisper ? '✓' : '✗'
      }`}
    >
      <span
        className={`live-dot h-1.5 w-1.5 rounded-full ${gemini ? 'bg-emerald-400' : 'bg-amber-400'}`}
      />
      {gemini ? 'Gemini Active' : 'Local Fallback Mode'}
    </Badge>
  )
}

function StatCard({ icon: Icon, label, value, loading, accent }) {
  return (
    <div className="panel group relative overflow-hidden p-5 transition hover:border-[var(--primary)]/50">
      <div
        className="absolute -right-8 -top-8 h-24 w-24 rounded-full opacity-20 blur-2xl transition group-hover:opacity-40"
        style={{ background: accent }}
      />
      <div className="flex items-center justify-between">
        <span
          className="flex h-9 w-9 items-center justify-center rounded-lg"
          style={{ background: `color-mix(in srgb, ${accent} 18%, transparent)`, color: accent }}
        >
          <Icon size={17} />
        </span>
        <TrendingUp size={14} className="text-[var(--muted-foreground)]" />
      </div>
      {loading ? (
        <Skeleton className="mt-4 h-7 w-16" />
      ) : (
        <p className="mt-4 text-3xl font-bold tracking-tight">{value ?? '—'}</p>
      )}
      <p className="mt-1 text-sm text-[var(--muted-foreground)]">{label}</p>
    </div>
  )
}

function ProjectCard({ video }) {
  const thumbs = video.thumbnail_url
  return (
    <Link
      to={`/generate/${video.id}`}
      className="panel group overflow-hidden transition duration-200 hover:-translate-y-0.5 hover:border-[var(--primary)]/60 hover:shadow-xl hover:shadow-[var(--primary)]/10"
    >
      <div className="relative aspect-video overflow-hidden bg-[var(--card-2)]">
        {thumbs ? (
          <img
            src={thumbs}
            alt={video.filename}
            className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
            onError={(e) => {
              e.currentTarget.style.display = 'none'
            }}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <Video size={26} className="text-[var(--muted-foreground)]" />
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
        <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] font-medium text-white backdrop-blur">
          <Clock size={11} /> {formatDuration(video.duration)}
        </span>
        <span className="absolute left-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-medium capitalize text-white backdrop-blur">
          {video.status}
        </span>
      </div>
      <div className="p-4">
        <p className="truncate font-medium" title={video.filename}>
          {video.filename}
        </p>
        <div className="mt-2 flex items-center justify-between text-xs text-[var(--muted-foreground)]">
          <span className="flex items-center gap-1">
            <Layers size={12} />
            {video.clip_count ?? 0} clip{(video.clip_count ?? 0) === 1 ? '' : 's'}
          </span>
          <span>{formatDate(video.created_at)}</span>
        </div>
      </div>
    </Link>
  )
}

export default function Dashboard() {
  const stats = useAsync(() => apiGet('/api/stats'), [])
  const videos = useAsync(() => apiGet('/api/videos'), [])

  const list = Array.isArray(videos.data) ? videos.data : []

  return (
    <div className="animate-fade-in space-y-10">
      {/* ---------- Hero ---------- */}
      <section className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] px-6 py-10 sm:px-10 sm:py-14">
        <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-[var(--primary)]/25 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 -right-16 h-72 w-72 rounded-full bg-[var(--accent)]/15 blur-3xl" />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <HealthBadge />
              <Badge className="border-[var(--border)] bg-[var(--card-2)] text-[var(--muted-foreground)]">
                <Sparkles size={11} className="text-[var(--accent)]" />
                AI highlight detection
              </Badge>
            </div>
            <h1 className="text-3xl font-bold leading-tight tracking-tight sm:text-4xl">
              Turn long videos into{' '}
              <span className="text-gradient">viral clips</span> — in seconds.
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-[var(--muted-foreground)] sm:text-base">
              ClipGenius AI transcribes, finds the strongest hooks, ranks them and cuts
              ready-to-post shorts with captions, reframing and a full timeline editor.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link to="/upload" className="btn btn-primary px-5 py-2.5">
                <Plus size={16} /> Upload a video
              </Link>
              <a href="#projects" className="btn btn-ghost px-5 py-2.5">
                Browse projects <ArrowRight size={15} />
              </a>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:w-72">
            {[
              ['1', 'Upload any MP4 / MOV / MKV / WebM'],
              ['2', 'AI picks the ranked highlights'],
              ['3', 'Tune it in the timeline editor'],
              ['4', 'Export vertical-ready clips'],
            ].map(([n, text]) => (
              <div key={n} className="rounded-xl border border-[var(--border)] bg-[var(--background)]/70 p-3">
                <span className="mono text-xs font-bold text-[var(--accent)]">0{n}</span>
                <p className="mt-1 text-xs leading-snug text-[var(--muted-foreground)]">{text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- Stats ---------- */}
      <section>
        <SectionHeading title="Workspace stats" subtitle="Live counters from the backend" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            icon={Film}
            label="Videos processed"
            value={stats.data?.processed}
            loading={stats.loading}
            accent="#7c5cff"
          />
          <StatCard
            icon={Layers}
            label="Clips generated"
            value={stats.data?.clips_generated}
            loading={stats.loading}
            accent="#22d3ee"
          />
          <StatCard
            icon={Activity}
            label="API health"
            value={stats.error ? 'Offline' : 'Healthy'}
            loading={stats.loading}
            accent={stats.error ? '#f87171' : '#34d399'}
          />
          <StatCard
            icon={Video}
            label="Projects in library"
            value={videos.loading ? undefined : list.length}
            loading={videos.loading}
            accent="#f472b6"
          />
        </div>
        {stats.error && (
          <div className="mt-4">
            <ErrorState
              error={stats.error}
              onRetry={stats.run}
              title="Could not load stats"
            />
          </div>
        )}
      </section>

      {/* ---------- Recent projects ---------- */}
      <section id="projects">
        <SectionHeading
          title="Recent projects"
          subtitle="Pick up where you left off"
          action={
            <Link to="/upload" className="btn btn-ghost">
              <Plus size={15} /> New project
            </Link>
          }
        />

        {videos.loading ? (
          <SkeletonGrid />
        ) : videos.error ? (
          <ErrorState error={videos.error} onRetry={videos.run} title="Could not load projects" />
        ) : list.length === 0 ? (
          <EmptyState
            icon={Film}
            title="No videos yet"
            description="Upload your first long-form video and ClipGenius will find the best moments automatically."
            action={
              <Link to="/upload" className="btn btn-primary">
                <Plus size={15} /> Upload a video
              </Link>
            }
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((v) => (
              <ProjectCard key={v.id} video={v} />
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
