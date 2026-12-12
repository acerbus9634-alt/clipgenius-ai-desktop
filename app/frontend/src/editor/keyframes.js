/**
 * Keyframe engine — easing curves + evaluation shared by the live preview,
 * the timeline lane and the properties panel.
 *
 * Track keys (must match backend edit_state.Keyframe):
 *   "transform.scale" | "transform.x_offset" | "transform.y_offset"
 *   | "rotation" | "opacity"
 * Each track is a sorted list of { t, v, ease } where `ease` describes the
 * curve FROM this keyframe toward the NEXT one.
 */

export const TRACK_KEYS = [
  { key: 'transform.scale', field: 'scale', label: 'Scale', min: 0.5, max: 2.5, step: 0.01, def: 1, color: '#ffd60a' },
  { key: 'transform.x_offset', field: 'x_offset', label: 'X offset', min: -1, max: 1, step: 0.01, def: 0, color: '#00d4ff' },
  { key: 'transform.y_offset', field: 'y_offset', label: 'Y offset', min: -1, max: 1, step: 0.01, def: 0, color: '#7c6cff' },
  { key: 'rotation', field: 'rotation', label: 'Rotation °', min: -180, max: 180, step: 1, def: 0, color: '#ff6b6b' },
  { key: 'opacity', field: 'opacity', label: 'Opacity', min: 0, max: 1, step: 0.01, def: 1, color: '#34d399' },
]

export const EASING_NAMES = ['linear', 'easeIn', 'easeOut', 'easeInOut']

const EASE = {
  linear: (u) => u,
  easeIn: (u) => u * u,
  easeOut: (u) => 1 - (1 - u) * (1 - u),
  easeInOut: (u) => (u < 0.5 ? 2 * u * u : 1 - ((2 - 2 * u) ** 2) / 2),
}

/** Evaluate one track at time t. Empty track -> `fallback` (the static value). */
export function evalTrack(track, t, fallback = 0) {
  if (!track || track.length === 0) return fallback
  const kfs = [...track].sort((a, b) => a.t - b.t)
  if (t <= kfs[0].t) return kfs[0].v
  const last = kfs[kfs.length - 1]
  if (t >= last.t) return last.v
  for (let i = 0; i < kfs.length - 1; i += 1) {
    const a = kfs[i]
    const b = kfs[i + 1]
    if (t >= a.t && t <= b.t) {
      const span = b.t - a.t
      const u = span <= 0 ? 1 : (t - a.t) / span
      const fn = EASE[a.ease] || EASE.easeInOut
      return a.v + (b.v - a.v) * fn(u)
    }
  }
  return last.v
}

/** Read a dotted path ("transform.scale" / "rotation") off a plain state object. */
export function getPathValue(state, path) {
  return path.split('.').reduce((o, k) => (o == null ? o : o[k]), state)
}

/**
 * Resolve the effective transform at time t: static values, with any
 * keyframed track overriding its static counterpart.
 * @returns {{scale:number, x_offset:number, y_offset:number, rotation:number, opacity:number}}
 */
export function evaluateTransform(state, t) {
  const base = state?.transform || {}
  const out = {
    scale: base.scale ?? 1,
    x_offset: base.x_offset ?? 0,
    y_offset: base.y_offset ?? 0,
    rotation: base.rotation ?? 0,
    opacity: base.opacity ?? 1,
  }
  const kf = state?.keyframes || {}
  for (const { key, field } of TRACK_KEYS) {
    const track = kf[key]
    if (track && track.length) out[field] = evalTrack(track, t, out[field])
  }
  return out
}

/** True when the state has at least one keyframe anywhere. */
export function hasAnyKeyframes(state) {
  const kf = state?.keyframes || {}
  return Object.values(kf).some((tr) => tr && tr.length)
}

/** Current value of a track at time t (static fallback = the dotted path value). */
export function currentTrackValue(state, key, t) {
  const track = state?.keyframes?.[key] || []
  return evalTrack(track, t, getPathValue(state, key) ?? 0)
}

const round2 = (n) => Math.round(n * 100) / 100

/**
 * Add a keyframe at time t (or remove the one already there — toggle).
 * @returns the NEW keyframes dict (immutable).
 */
export function toggleKeyframe(state, key, t, { ease = 'easeInOut' } = {}) {
  const list = [...(state?.keyframes?.[key] || [])]
  const at = list.findIndex((k) => Math.abs(k.t - t) < 0.08)
  let next
  if (at >= 0) {
    next = list.filter((_, i) => i !== at)
  } else {
    next = [...list, { t: round2(Math.max(0, t)), v: round2(currentTrackValue(state, key, t)), ease }].sort(
      (a, b) => a.t - b.t,
    )
  }
  const all = { ...(state?.keyframes || {}), [key]: next }
  if (next.length === 0) delete all[key]
  return all
}

/** Move an existing keyframe (timeline drag). `tol` matches the source kf. */
export function moveKeyframe(state, key, fromT, toT) {
  const list = (state?.keyframes?.[key] || []).map((k) =>
    Math.abs(k.t - fromT) < 0.05 ? { ...k, t: round2(Math.max(0, toT)) } : k,
  )
  list.sort((a, b) => a.t - b.t)
  return { ...(state?.keyframes || {}), [key]: list }
}

/** Set the easing of the keyframe sitting at `t` (properties panel select). */
export function setKeyframeEase(state, key, t, ease) {
  const list = (state?.keyframes?.[key] || []).map((k) =>
    Math.abs(k.t - t) < 0.08 ? { ...k, ease } : k,
  )
  return { ...(state?.keyframes || {}), [key]: list }
}

/** Drop an entire track. */
export function clearTrack(state, key) {
  const all = { ...(state?.keyframes || {}) }
  delete all[key]
  return all
}
