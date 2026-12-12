import { useState } from 'react'
import { Diamond, Plus, Trash2, Type } from 'lucide-react'
import { clamp } from '../lib/format.js'
import { defaultTextOverlay, setStatePath } from './state.js'
import { Field } from '../components/ui.jsx'
import {
  EASING_NAMES,
  TRACK_KEYS,
  clearTrack,
  currentTrackValue,
  setKeyframeEase,
  toggleKeyframe,
} from './keyframes.js'

function Range({ label, value, min, max, step = 0.01, onChange, format }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
        <span>{label}</span>
        <span className="mono normal-case text-[var(--accent)]">
          {format ? format(value) : value}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
      />
    </div>
  )
}

function Toggle({ label, checked, onChange }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
        {label}
      </span>
      <button
        onClick={() => onChange(!checked)}
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className={`relative h-5 w-9 rounded-full transition ${checked ? 'bg-[var(--primary)]' : 'bg-[var(--border)]'}`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`}
        />
      </button>
    </div>
  )
}

function Section({ title, children, defaultOpen = true }) {
  return (
    <details open={defaultOpen} className="group border-b border-[var(--border)] px-4 py-3">
      <summary className="cursor-pointer list-none text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)] transition hover:text-[var(--foreground)]">
        {title}
      </summary>
      <div className="mt-3 space-y-3">{children}</div>
    </details>
  )
}

export default function PropertiesPanel({ state, patch, currentTime = 0 }) {
  const { trim, aspect, background, transform, filters, text_overlays, subtitles, audio, quality } =
    state

  /* ---------- keyframes ---------- */
  const keyframes = state.keyframes || {}
  const [defaultEase, setDefaultEase] = useState(() =>
    Object.fromEntries(TRACK_KEYS.map((t) => [t.key, 'easeInOut'])),
  )
  const trackAtPlayhead = (key) =>
    (keyframes[key] || []).find((k) => Math.abs(k.t - currentTime) < 0.08) || null

  const toggleKf = (track) => {
    patch(
      'keyframes',
      toggleKeyframe(state, track.key, currentTime, { ease: defaultEase[track.key] }),
    )
  }
  const changeEase = (track, ease) => {
    const kf = trackAtPlayhead(track.key)
    if (kf) patch('keyframes', setKeyframeEase(state, track.key, currentTime, ease))
    setDefaultEase((m) => ({ ...m, [track.key]: ease }))
  }
  const clearKf = (track) => patch('keyframes', clearTrack(state, track.key))

  const addOverlay = () => {
    const id = `t${Date.now().toString(36)}`
    const o = defaultTextOverlay(id)
    o.start = clamp(state.trim.start, 0, state.source.duration || 0)
    o.end = Math.min(o.start + 5, state.source.duration || o.start + 5)
    patch('text_overlays', [...text_overlays, o])
  }
  const updateOverlay = (id, key, value) =>
    patch(
      'text_overlays',
      text_overlays.map((o) => (o.id === id ? setStatePath(o, key, value) : o)),
    )
  const removeOverlay = (id) => patch('text_overlays', text_overlays.filter((o) => o.id !== id))

  return (
    <div className="h-full overflow-y-auto">
      {/* ---------- aspect / quality quick picks ---------- */}
      <Section title="Format">
        <div className="grid grid-cols-3 gap-1.5">
          {['9:16', '16:9', '1:1'].map((a) => (
            <button
              key={a}
              onClick={() => patch('aspect', a)}
              className={`rounded-lg border px-2 py-2 text-xs font-semibold transition ${
                aspect === a
                  ? 'border-[var(--primary)] bg-[var(--primary)]/20 text-[var(--foreground)]'
                  : 'border-[var(--border)] bg-[var(--card-2)] text-[var(--muted-foreground)] hover:border-[var(--primary)]'
              }`}
            >
              {a}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {['720p', '1080p'].map((q) => (
            <button
              key={q}
              onClick={() => patch('quality', q)}
              className={`rounded-lg border px-2 py-1.5 text-xs font-semibold transition ${
                quality === q
                  ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
                  : 'border-[var(--border)] bg-[var(--card-2)] text-[var(--muted-foreground)] hover:border-[var(--accent)]'
              }`}
            >
              {q}
            </button>
          ))}
        </div>
        <Range
          label="CRF (lower = better)"
          value={state.crf}
          min={14}
          max={34}
          step={1}
          onChange={(v) => patch('crf', Math.round(v))}
        />
      </Section>

      {/* ---------- trim ---------- */}
      <Section title="Trim">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Start (s)">
            <input
              type="number"
              className="field mono"
              value={trim.start}
              step={0.1}
              min={0}
              onChange={(e) =>
                patch('trim', { ...trim, start: clamp(Number(e.target.value), 0, trim.end - 0.1) })
              }
            />
          </Field>
          <Field label="End (s)">
            <input
              type="number"
              className="field mono"
              value={trim.end}
              step={0.1}
              onChange={(e) =>
                patch('trim', {
                  ...trim,
                  end: clamp(Number(e.target.value), trim.start + 0.1, state.source.duration || 1e6),
                })
              }
            />
          </Field>
        </div>
        <p className="text-[11px] text-[var(--muted-foreground)]">
          Duration: <span className="mono text-[var(--accent)]">{(trim.end - trim.start).toFixed(1)}s</span>
        </p>
      </Section>

      {/* ---------- background ---------- */}
      <Section title="Background">
        <div className="grid grid-cols-4 gap-1.5">
          {['blur', 'color', 'image', 'none'].map((m) => (
            <button
              key={m}
              onClick={() => patch('background', { ...background, mode: m })}
              className={`rounded-lg border px-1 py-1.5 text-[11px] font-semibold capitalize transition ${
                background.mode === m
                  ? 'border-[var(--primary)] bg-[var(--primary)]/20 text-[var(--foreground)]'
                  : 'border-[var(--border)] bg-[var(--card-2)] text-[var(--muted-foreground)] hover:border-[var(--primary)]'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
        {background.mode === 'color' && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--muted-foreground)]">Color</span>
            <input
              type="color"
              value={background.color}
              onChange={(e) => patch('background', { ...background, color: e.target.value })}
              className="h-7 w-14 cursor-pointer rounded border border-[var(--border)] bg-transparent"
            />
          </div>
        )}
        {background.mode === 'image' && (
          <Field label="Image path (/media/thumbs/…)">
            <input
              type="text"
              className="field mono"
              placeholder="/media/thumbs/bg.jpg"
              value={background.image_path || ''}
              onChange={(e) => patch('background', { ...background, image_path: e.target.value || null })}
            />
          </Field>
        )}
        {(background.mode === 'blur' || background.mode === 'image') && (
          <Range
            label="Blur"
            value={background.blur}
            min={0}
            max={64}
            step={1}
            onChange={(v) => patch('background', { ...background, blur: v })}
            format={(v) => `${v}px`}
          />
        )}
      </Section>

      {/* ---------- transform + keyframes ---------- */}
      <Section title="Transform">
        <Range
          label="Scale"
          value={transform.scale}
          min={0.5}
          max={2.5}
          onChange={(v) => patch('transform', { ...transform, scale: v })}
        />
        <Range
          label="X offset"
          value={transform.x_offset}
          min={-1}
          max={1}
          onChange={(v) => patch('transform', { ...transform, x_offset: v })}
        />
        <Range
          label="Y offset"
          value={transform.y_offset}
          min={-1}
          max={1}
          onChange={(v) => patch('transform', { ...transform, y_offset: v })}
        />
        <Range
          label="Rotation"
          value={transform.rotation ?? 0}
          min={-180}
          max={180}
          step={1}
          onChange={(v) => patch('transform', { ...transform, rotation: v })}
          format={(v) => `${Math.round(v)}°`}
        />
        <Range
          label="Opacity"
          value={transform.opacity ?? 1}
          min={0}
          max={1}
          onChange={(v) => patch('transform', { ...transform, opacity: v })}
          format={(v) => `${Math.round(v * 100)}%`}
        />
        <button
          onClick={() =>
            patch('transform', { scale: 1, x_offset: 0, y_offset: 0, rotation: 0, opacity: 1 })
          }
          className="btn btn-ghost w-full !py-1.5 !text-xs"
        >
          Reset transform
        </button>

        {/* ---------- keyframe tracks ---------- */}
        <div className="mt-2 border-t border-[var(--border)] pt-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
              Keyframes
            </span>
            <span className="mono text-[10px] text-[var(--muted-foreground)]">
              at {currentTime.toFixed(2)}s
            </span>
          </div>
          <div className="space-y-1.5">
            {TRACK_KEYS.map((track) => {
              const list = keyframes[track.key] || []
              const atKf = trackAtPlayhead(track.key)
              const value = currentTrackValue(state, track.key, currentTime)
              return (
                <div
                  key={track.key}
                  className="rounded-lg border border-[var(--border)] bg-[var(--card-2)] px-2 py-1.5"
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 shrink-0 rotate-45 rounded-[1px]"
                      style={{ backgroundColor: track.color }}
                      aria-hidden
                    />
                    <span className="w-16 shrink-0 truncate text-[11px] font-semibold text-[var(--muted-foreground)]">
                      {track.label}
                    </span>
                    <span className="mono flex-1 text-right text-[11px] text-[var(--accent)]">
                      {track.step >= 1 ? Math.round(value) : value.toFixed(2)}
                      {list.length > 0 && (
                        <span className="ml-1 text-[var(--muted-foreground)]">◆{list.length}</span>
                      )}
                    </span>
                    <button
                      onClick={() => toggleKf(track)}
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded border transition ${
                        atKf
                          ? 'border-[var(--accent)] bg-[var(--accent)]/20 text-[var(--accent)]'
                          : 'border-[var(--border)] text-[var(--muted-foreground)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                      }`}
                      title={
                        atKf
                          ? `Remove keyframe at ${currentTime.toFixed(2)}s`
                          : `Add keyframe at ${currentTime.toFixed(2)}s with the current value`
                      }
                      aria-label={atKf ? 'Remove keyframe' : 'Add keyframe'}
                    >
                      <Diamond size={11} fill={atKf ? 'currentColor' : 'none'} />
                    </button>
                    {list.length > 0 && (
                      <button
                        onClick={() => clearKf(track)}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[var(--border)] text-[var(--muted-foreground)] transition hover:text-[var(--danger)]"
                        title="Clear this track's keyframes"
                        aria-label="Clear track"
                      >
                        <Trash2 size={10} />
                      </button>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 pl-[26px]">
                    <span className="text-[9px] uppercase tracking-wide text-[var(--muted-foreground)]">
                      ease
                    </span>
                    <select
                      className="field !flex-1 !py-0.5 !text-[10px]"
                      value={atKf ? atKf.ease : defaultEase[track.key]}
                      onChange={(e) => changeEase(track, e.target.value)}
                      aria-label={`${track.label} easing`}
                    >
                      {EASING_NAMES.map((e) => (
                        <option key={e} value={e}>
                          {e}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )
            })}
          </div>
          <p className="mt-2 text-[10px] leading-relaxed text-[var(--muted-foreground)]">
            Move the playhead, set a value, hit ◆ — then move the playhead again and change the
            value to animate between them. Keyframed tracks override their static slider during
            preview and export.
          </p>
        </div>
      </Section>

      {/* ---------- filters ---------- */}
      <Section title="Filters">
        <Range
          label="Brightness"
          value={filters.brightness}
          min={-0.5}
          max={0.5}
          onChange={(v) => patch('filters', { ...filters, brightness: v })}
        />
        <Range
          label="Contrast"
          value={filters.contrast}
          min={0.5}
          max={2}
          onChange={(v) => patch('filters', { ...filters, contrast: v })}
        />
        <Range
          label="Saturation"
          value={filters.saturation}
          min={0}
          max={2.5}
          onChange={(v) => patch('filters', { ...filters, saturation: v })}
        />
        <Range
          label="Blur"
          value={filters.blur}
          min={0}
          max={20}
          step={0.5}
          onChange={(v) => patch('filters', { ...filters, blur: v })}
          format={(v) => `${v}px`}
        />
        <Range
          label="Speed"
          value={filters.speed}
          min={0.5}
          max={2}
          step={0.05}
          onChange={(v) => patch('filters', { ...filters, speed: v })}
          format={(v) => `${v.toFixed(2)}×`}
        />
      </Section>

      {/* ---------- text overlays ---------- */}
      <Section title={`Text overlays (${text_overlays.length})`}>
        {text_overlays.length === 0 && (
          <p className="text-[11px] text-[var(--muted-foreground)]">No overlays yet.</p>
        )}
        <div className="space-y-3">
          {text_overlays.map((o) => (
            <div key={o.id} className="rounded-lg border border-[var(--border)] bg-[var(--card-2)] p-2.5">
              <div className="mb-2 flex items-center gap-2">
                <Type size={12} className="text-[var(--primary)]" />
                <input
                  className="field !py-1 flex-1"
                  value={o.text}
                  onChange={(e) => updateOverlay(o.id, 'text', e.target.value)}
                  placeholder="Caption text"
                />
                <button
                  onClick={() => removeOverlay(o.id)}
                  className="text-[var(--muted-foreground)] transition hover:text-[var(--danger)]"
                  aria-label="Delete overlay"
                >
                  <Trash2 size={13} />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="X (0–1)">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="1"
                    className="field mono !py-1"
                    value={o.x}
                    onChange={(e) => updateOverlay(o.id, 'x', clamp(Number(e.target.value), 0, 1))}
                  />
                </Field>
                <Field label="Y (0–1)">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="1"
                    className="field mono !py-1"
                    value={o.y}
                    onChange={(e) => updateOverlay(o.id, 'y', clamp(Number(e.target.value), 0, 1))}
                  />
                </Field>
                <Field label="Size">
                  <input
                    type="number"
                    step="1"
                    min="8"
                    max="200"
                    className="field mono !py-1"
                    value={o.size}
                    onChange={(e) => updateOverlay(o.id, 'size', clamp(Math.round(Number(e.target.value)), 8, 240))}
                  />
                </Field>
                <Field label="Color">
                  <input
                    type="color"
                    className="h-[30px] w-full cursor-pointer rounded border border-[var(--border)] bg-transparent"
                    value={o.color}
                    onChange={(e) => updateOverlay(o.id, 'color', e.target.value)}
                  />
                </Field>
                <Field label="Start (s)">
                  <input
                    type="number"
                    step="0.1"
                    className="field mono !py-1"
                    value={o.start}
                    onChange={(e) => updateOverlay(o.id, 'start', Number(e.target.value))}
                  />
                </Field>
                <Field label="End (s)">
                  <input
                    type="number"
                    step="0.1"
                    className="field mono !py-1"
                    value={o.end}
                    onChange={(e) => updateOverlay(o.id, 'end', Number(e.target.value))}
                  />
                </Field>
              </div>
              <Toggle
                label="Bold"
                checked={o.bold}
                onChange={(v) => updateOverlay(o.id, 'bold', v)}
              />
            </div>
          ))}
        </div>
        <button onClick={addOverlay} className="btn btn-ghost w-full !py-1.5 !text-xs">
          <Plus size={13} /> Add overlay
        </button>
      </Section>

      {/* ---------- subtitles ---------- */}
      <Section title="Subtitles" defaultOpen={false}>
        <Toggle
          label="Enabled"
          checked={subtitles.enabled}
          onChange={(v) => patch('subtitles', { ...subtitles, enabled: v })}
        />
        <Field label="Font">
          <select
            className="field"
            value={subtitles.style.font}
            onChange={(e) =>
              patch('subtitles', { ...subtitles, style: { ...subtitles.style, font: e.target.value } })
            }
          >
            {['Arial', 'Helvetica', 'Impact', 'Georgia', 'Verdana', 'Courier New'].map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </Field>
        <Range
          label="Size"
          value={subtitles.style.size}
          min={12}
          max={96}
          step={1}
          onChange={(v) => patch('subtitles', { ...subtitles, style: { ...subtitles.style, size: v } })}
        />
        <div className="grid grid-cols-2 gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--muted-foreground)]">Text</span>
            <input
              type="color"
              value={subtitles.style.color}
              onChange={(e) =>
                patch('subtitles', { ...subtitles, style: { ...subtitles.style, color: e.target.value } })
              }
              className="h-7 w-12 cursor-pointer rounded border border-[var(--border)] bg-transparent"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--muted-foreground)]">Highlight</span>
            <input
              type="color"
              value={subtitles.style.highlight}
              onChange={(e) =>
                patch('subtitles', {
                  ...subtitles,
                  style: { ...subtitles.style, highlight: e.target.value },
                })
              }
              className="h-7 w-12 cursor-pointer rounded border border-[var(--border)] bg-transparent"
            />
          </div>
        </div>
        <Toggle
          label="Outline"
          checked={subtitles.style.outline}
          onChange={(v) => patch('subtitles', { ...subtitles, style: { ...subtitles.style, outline: v } })}
        />
      </Section>

      {/* ---------- audio ---------- */}
      <Section title="Audio" defaultOpen={false}>
        <Range
          label="Original gain"
          value={audio.original_gain}
          min={0}
          max={2}
          onChange={(v) => patch('audio', { ...audio, original_gain: v })}
        />
        <Toggle label="Mute original" checked={audio.muted} onChange={(v) => patch('audio', { ...audio, muted: v })} />
        <Field label="Music track path">
          <input
            type="text"
            className="field mono"
            placeholder="/media/music/track.mp3"
            value={audio.music_path || ''}
            onChange={(e) => patch('audio', { ...audio, music_path: e.target.value || null })}
          />
        </Field>
        <Range
          label="Music gain"
          value={audio.music_gain}
          min={0}
          max={2}
          onChange={(v) => patch('audio', { ...audio, music_gain: v })}
        />
        <Range
          label="Music offset"
          value={audio.music_offset}
          min={0}
          max={Math.max(1, state.source.duration || 60)}
          step={0.5}
          onChange={(v) => patch('audio', { ...audio, music_offset: v })}
          format={(v) => `${v}s`}
        />
        <Range
          label="Fade in"
          value={audio.fade_in}
          min={0}
          max={10}
          step={0.1}
          onChange={(v) => patch('audio', { ...audio, fade_in: v })}
          format={(v) => `${v}s`}
        />
        <Range
          label="Fade out"
          value={audio.fade_out}
          min={0}
          max={10}
          step={0.1}
          onChange={(v) => patch('audio', { ...audio, fade_out: v })}
          format={(v) => `${v}s`}
        />
      </Section>
    </div>
  )
}
