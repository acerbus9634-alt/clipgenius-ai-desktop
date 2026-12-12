import { useEffect, useRef, useState } from 'react'
import { ChevronFirst, Frame, Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { useElementSize } from '../lib/hooks.js'
import { formatTimecode } from '../lib/format.js'
import { ASPECT_RATIO_VALUE, outputHeight } from './state.js'
import { evaluateTransform, hasAnyKeyframes } from './keyframes.js'

/**
 * Live preview: aspect-ratio viewport rendering the source <video> with
 * CSS filters + transform, a background layer (blurred copy / color / image),
 * absolutely positioned text overlays and a subtitle style preview.
 */
export default function PreviewStage({
  state,
  mediaUrl,
  videoRef,
  currentTime,
  playing,
  duration,
  onTogglePlay,
  onSeek,
  onTimeUpdate,
}) {
  const [boxRef, box] = useElementSize()
  const bgRef = useRef(null)
  const [safeZones, setSafeZones] = useState(false)
  const ratio = ASPECT_RATIO_VALUE[state.aspect] || 16 / 9

  // Fit the viewport inside the available box while preserving aspect ratio.
  let vw = box.width
  let vh = box.height
  if (vw > 0 && vh > 0) {
    vh = box.height
    vw = vh * ratio
    if (vw > box.width) {
      vw = box.width
      vh = vw / ratio
    }
  }
  const pxScale = vh > 0 ? vh / outputHeight(state.quality) : 0

  const { filters, background, text_overlays, subtitles } = state

  // Effective transform at the playhead — keyframed tracks override statics.
  const tf = evaluateTransform(state, currentTime)
  const animated = hasAnyKeyframes(state)

  // Keep the blurred background copy in sync with the main video.
  useEffect(() => {
    const bg = bgRef.current
    const main = videoRef.current
    if (!bg || !main) return
    if (Math.abs(bg.currentTime - main.currentTime) > 0.25) {
      try {
        bg.currentTime = main.currentTime
      } catch {
        /* not seekable yet */
      }
    }
    bg.playbackRate = main.playbackRate
    if (main.paused && !bg.paused) bg.pause()
    if (!main.paused && bg.paused) bg.play().catch(() => {})
  })

  const cssFilter = `brightness(${(1 + (filters.brightness || 0)).toFixed(3)}) contrast(${(
    filters.contrast ?? 1
  ).toFixed(3)}) saturate(${(filters.saturation ?? 1).toFixed(3)}) blur(${filters.blur || 0}px)`

  const visibleOverlays = text_overlays.filter(
    (o) => currentTime >= (o.start ?? 0) && currentTime <= (o.end ?? Infinity),
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* viewport */}
      <div
        ref={boxRef}
        className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3"
      >
        <div
          className="relative overflow-hidden rounded-xl border border-[var(--border)] bg-black shadow-2xl shadow-black/60"
          style={{ width: vw || 320, height: vh || 180 }}
        >
          {/* ---------- background layer ---------- */}
          <div
            className="absolute inset-0"
            style={{
              backgroundColor: background.mode === 'color' || background.mode === 'image' ? background.color : '#000',
              backgroundImage:
                background.mode === 'image' && background.image_path
                  ? `url(${background.image_path})`
                  : undefined,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
            }}
          />
          {background.mode === 'blur' && (
            <video
              ref={bgRef}
              src={mediaUrl}
              muted
              playsInline
              preload="auto"
              className="absolute inset-0 h-full w-full object-cover"
              style={{
                transform: 'scale(1.18)',
                filter: `blur(${background.blur ?? 24}px) saturate(1.25) brightness(0.65)`,
              }}
            />
          )}

          {/* ---------- main video ---------- */}
          <video
            ref={videoRef}
            src={mediaUrl}
            playsInline
            preload="auto"
            onTimeUpdate={onTimeUpdate}
            className="absolute inset-0 h-full w-full"
            style={{
              objectFit: 'contain',
              transform: `translate(${(tf.x_offset || 0) * 100}%, ${
                (tf.y_offset || 0) * 100
              }%) scale(${tf.scale ?? 1}) rotate(${tf.rotation || 0}deg)`,
              opacity: tf.opacity ?? 1,
              filter: cssFilter,
            }}
          />

          {/* ---------- text overlays ---------- */}
          {pxScale > 0 &&
            visibleOverlays.map((o) => (
              <div
                key={o.id}
                className="pointer-events-none absolute whitespace-nowrap leading-none"
                style={{
                  left: `${(o.x ?? 0.5) * 100}%`,
                  top: `${(o.y ?? 0.5) * 100}%`,
                  transform: 'translate(-50%, -50%)',
                  fontSize: `${Math.max(6, (o.size || 48) * pxScale)}px`,
                  color: o.color || '#ffffff',
                  fontWeight: o.bold ? 800 : 500,
                  textShadow: '0 2px 8px rgba(0,0,0,0.85), 0 0 2px rgba(0,0,0,0.9)',
                  fontFamily: 'var(--font-sans)',
                }}
              >
                {o.text}
              </div>
            ))}

          {/* ---------- subtitle style preview ---------- */}
          {subtitles.enabled && (
            <div
              className="pointer-events-none absolute bottom-[6%] left-1/2 w-[88%] -translate-x-1/2 text-center"
              style={{
                fontFamily: subtitles.style.font || 'Arial',
                fontSize: `${Math.max(6, (subtitles.style.size || 32) * pxScale)}px`,
                color: subtitles.style.color || '#ffffff',
                fontWeight: 700,
                lineHeight: 1.25,
                textShadow: subtitles.style.outline
                  ? '-1.5px -1.5px 0 #000, 1.5px -1.5px 0 #000, -1.5px 1.5px 0 #000, 1.5px 1.5px 0 #000, 0 3px 8px rgba(0,0,0,0.8)'
                  : '0 3px 8px rgba(0,0,0,0.7)',
              }}
            >
              Your captions appear here —{' '}
              <span style={{ color: subtitles.style.highlight || '#ffd60a' }}>like this</span>
            </div>
          )}

          {/* ---------- safe-zone guides ---------- */}
          {safeZones && (
            <div className="pointer-events-none absolute inset-0 z-20">
              {/* action safe (5%) + title safe (10%) */}
              <div className="absolute border border-dashed border-[var(--accent)]/75" style={{ inset: '5%' }} />
              <div className="absolute border border-dashed border-white/45" style={{ inset: '10%' }} />
              {/* center cross */}
              <div className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-white/30" />
              <div className="absolute left-0 top-1/2 h-px w-full -translate-y-1/2 bg-white/30" />
              {/* rule of thirds */}
              <div className="absolute inset-y-0 left-1/3 w-px bg-white/15" />
              <div className="absolute inset-y-0 left-2/3 w-px bg-white/15" />
              <div className="absolute inset-x-0 top-1/3 h-px bg-white/15" />
              <div className="absolute inset-x-0 top-2/3 h-px bg-white/15" />
              <span className="mono absolute bottom-[5%] left-1/2 -translate-x-1/2 rounded bg-black/60 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[var(--accent)]">
                safe zones
              </span>
            </div>
          )}

          {/* aspect tag */}
          <span className="mono absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white/80 backdrop-blur">
            {state.aspect} · {state.quality}
            {animated && (
              <span className="ml-1.5 text-[var(--accent)]" title="This project uses keyframed animation">
                ◆ anim
              </span>
            )}
          </span>
        </div>
      </div>

      {/* ---------- playback controls ---------- */}
      <div className="flex items-center gap-3 border-t border-[var(--border)] bg-[var(--card)] px-4 py-2.5">
        <button
          onClick={onTogglePlay}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--primary)] text-white transition hover:brightness-110"
          aria-label={playing ? 'Pause' : 'Play'}
        >
          {playing ? <Pause size={16} fill="white" /> : <Play size={16} className="ml-0.5" fill="white" />}
        </button>
        <button
          onClick={() => onSeek(state.trim.start)}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted-foreground)] transition hover:text-[var(--foreground)]"
          title="Jump to trim start"
        >
          <ChevronFirst size={16} />
        </button>
        <span className="mono text-xs">
          <span className="text-[var(--accent)]">{formatTimecode(currentTime, true)}</span>
          <span className="text-[var(--muted-foreground)]"> / {formatTimecode(duration)}</span>
        </span>

        {/* mini seek bar */}
        <input
          type="range"
          min={0}
          max={Math.max(duration, 0.1)}
          step={0.05}
          value={Math.min(currentTime, duration || 0)}
          onChange={(e) => onSeek(Number(e.target.value))}
          className="mx-2 flex-1"
          aria-label="Seek"
        />

        <span className="mono rounded-md border border-[var(--border)] px-2 py-1 text-[11px] text-[var(--muted-foreground)]">
          trim {formatTimecode(state.trim.start)} → {formatTimecode(state.trim.end)}
        </span>
        <button
          onClick={() => setSafeZones((v) => !v)}
          className={`flex h-8 w-8 items-center justify-center rounded-lg border transition ${
            safeZones
              ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
              : 'border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
          }`}
          title="Toggle safe-zone guides (action/title safe + thirds)"
          aria-label="Toggle safe-zone guides"
          aria-pressed={safeZones}
        >
          <Frame size={14} />
        </button>
        <Volume2 size={15} className={state.audio.muted ? 'hidden' : 'text-[var(--muted-foreground)]'} />
        {state.audio.muted && <VolumeX size={15} className="text-[var(--danger)]" />}
      </div>
    </div>
  )
}
