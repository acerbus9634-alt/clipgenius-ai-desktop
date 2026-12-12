/**
 * Canonical EditProjectState (see API_CONTRACT.md) — camelCase on the wire.
 * Every field below is persisted via POST /api/edit and understood by the
 * AI suggestion / chat / export endpoints.
 */

export function defaultTextOverlay(id = 't1') {
  return {
    id,
    text: 'HOOK',
    x: 0.5,
    y: 0.12,
    size: 48,
    color: '#ffffff',
    bold: true,
    start: 0.0,
    end: 5.0,
  }
}

/**
 * Build a sensible initial state for a video/clip.
 */
export function createEditState({
  videoId = null,
  sourcePath = null,
  duration = 0,
  trimStart = null,
  trimEnd = null,
} = {}) {
  const start = trimStart != null ? Number(trimStart) : 0
  const end = trimEnd != null ? Number(trimEnd) : duration || 0
  const safeEnd = end > start ? end : start + Math.min(30, Math.max(0, duration - start))

  return {
    video_id: videoId,
    source: { path: sourcePath, duration: duration || 0 },
    trim: { start, end: safeEnd },
    segments: [{ start, end: safeEnd }],
    aspect: '9:16',
    background: { mode: 'blur', color: '#101014', image_path: null, blur: 24 },
    transform: { scale: 1.0, x_offset: 0.0, y_offset: 0.0, rotation: 0.0, opacity: 1.0 },
    // keyframed tracks: "transform.scale" | "transform.x_offset" |
    // "transform.y_offset" | "rotation" | "opacity" -> [{t, v, ease}]
    keyframes: {},
    filters: { brightness: 0.0, contrast: 1.0, saturation: 1.0, blur: 0.0, speed: 1.0 },
    text_overlays: [defaultTextOverlay()],
    subtitles: {
      enabled: false,
      style: { font: 'Arial', size: 32, color: '#ffffff', outline: true, highlight: '#ffd60a' },
    },
    audio: {
      original_gain: 1.0,
      muted: false,
      music_path: null,
      music_offset: 0.0,
      music_gain: 0.5,
      fade_in: 0.0,
      fade_out: 0.0,
    },
    quality: '1080p',
    crf: 23,
  }
}

/** Immutably set a dotted path on the state object. */
export function setStatePath(state, path, value) {
  const keys = path.split('.')
  const next = { ...state }
  let cursor = next
  for (let i = 0; i < keys.length - 1; i += 1) {
    cursor[keys[i]] = { ...cursor[keys[i]] }
    cursor = cursor[keys[i]]
  }
  cursor[keys[keys.length - 1]] = value
  return next
}

/** Output pixel height for the chosen quality (text overlays are authored at this size). */
export const outputHeight = (quality) => (quality === '720p' ? 720 : 1080)

export const ASPECT_RATIO_VALUE = { '9:16': 9 / 16, '16:9': 16 / 9, '1:1': 1 }
