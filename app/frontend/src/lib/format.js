/** Formatting + small math helpers shared across the app. */

export const clamp = (v, min, max) => Math.min(max, Math.max(min, v))

/** 634.2 -> "10:34" */
export function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const pad = (n) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`
}

/** 634.2 -> "10:34.200" (timeline precision) */
export function formatTimecode(seconds, precise = false) {
  const total = Math.max(0, Number(seconds) || 0)
  const m = Math.floor(total / 60)
  const sec = Math.floor(total % 60)
  const ms = Math.round((total - Math.floor(total)) * 1000)
  const pad = (n) => String(n).padStart(2, '0')
  if (precise) return `${pad(m)}:${pad(sec)}.${String(ms).padStart(3, '0')}`
  return `${pad(m)}:${pad(sec)}`
}

export function formatBytes(bytes) {
  const b = Number(bytes) || 0
  if (b < 1024) return `${b} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = b / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i += 1
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`
}

export function formatDate(iso) {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return iso
  }
}

/** Platform colours for badges. */
export const PLATFORM_STYLES = {
  TikTok: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/40',
  Shorts: 'bg-red-500/15 text-red-300 border-red-500/40',
  YouTube: 'bg-red-600/15 text-red-300 border-red-600/40',
  Reels: 'bg-pink-500/15 text-pink-300 border-pink-500/40',
  Instagram: 'bg-orange-500/15 text-orange-300 border-orange-500/40',
  LinkedIn: 'bg-sky-500/15 text-sky-300 border-sky-500/40',
  X: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/40',
}

export function platformStyle(platform) {
  return PLATFORM_STYLES[platform] || 'bg-[var(--primary)]/15 text-[#c7bcff] border-[var(--primary)]/40'
}

export const ASPECT_RATIOS = { '9:16': 9 / 16, '16:9': 16 / 9, '1:1': 1 }
