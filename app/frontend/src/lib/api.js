/**
 * ClipGenius AI — API helper.
 * Thin fetch wrapper with JSON + `{ detail }` error handling, XHR upload with
 * real progress, and a generic polling helper used by job/export polling.
 */

export class ApiError extends Error {
  constructor(message, status = 0, payload = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.payload = payload
  }
}

async function parseBody(res) {
  const ct = res.headers.get('content-type') || ''
  if (ct.includes('application/json')) {
    try {
      return await res.json()
    } catch {
      return null
    }
  }
  const text = await res.text().catch(() => '')
  return text || null
}

/**
 * Core request helper.
 * @param {string} path e.g. "/api/health"
 * @param {RequestInit & { body?: any }} options JSON body is stringified automatically.
 */
export async function apiFetch(path, options = {}) {
  const { body, headers, ...rest } = options
  const init = { ...rest, headers: { ...(headers || {}) } }
  if (body !== undefined && body !== null) {
    init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json'
    init.body = typeof body === 'string' ? body : JSON.stringify(body)
  }

  let res
  try {
    res = await fetch(path, init)
  } catch (err) {
    throw new ApiError(
      'Cannot reach the ClipGenius backend. Is it running on port 8000?',
      0,
      null,
    )
  }

  const data = await parseBody(res)
  if (!res.ok) {
    let message = `Request failed (${res.status})`
    if (data && typeof data === 'object') {
      if (typeof data.detail === 'string') message = data.detail
      else if (Array.isArray(data.detail)) message = data.detail.map((d) => d.msg || JSON.stringify(d)).join(', ')
      else message = JSON.stringify(data)
    } else if (typeof data === 'string' && data.trim()) {
      message = data.slice(0, 300)
    }
    throw new ApiError(message, res.status, data)
  }
  return data
}

export const apiGet = (path) => apiFetch(path, { method: 'GET' })
export const apiPost = (path, body) => apiFetch(path, { method: 'POST', body })
export const apiPut = (path, body) => apiFetch(path, { method: 'PUT', body })
export const apiDelete = (path) => apiFetch(path, { method: 'DELETE' })

/**
 * Upload a file via XHR so we get real `upload.onprogress` events.
 * @returns {Promise<any>} parsed JSON response
 */
export function uploadFile(file, { onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/upload')

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(Math.round((e.loaded / e.total) * 100), e.loaded, e.total)
      }
    }
    xhr.onload = () => {
      let data = null
      try {
        data = JSON.parse(xhr.responseText)
      } catch {
        data = null
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data)
      } else {
        const detail =
          (data && data.detail) || `Upload failed (${xhr.status})`
        reject(new ApiError(typeof detail === 'string' ? detail : JSON.stringify(detail), xhr.status, data))
      }
    }
    xhr.onerror = () =>
      reject(new ApiError('Network error during upload — is the backend running?', 0, null))
    xhr.onabort = () => reject(new ApiError('Upload cancelled', 0, null))

    if (signal) {
      signal.addEventListener('abort', () => xhr.abort(), { once: true })
    }

    const form = new FormData()
    form.append('file', file)
    xhr.send(form)
  })
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Generic poller. Calls `fetcher` every `interval` ms until `shouldStop(result)`
 * returns true (or an error is thrown).
 */
export async function pollUntil(fetcher, { interval = 1500, shouldStop, signal, onTick } = {}) {
  for (;;) {
    if (signal?.aborted) throw new ApiError('Polling cancelled', 0, null)
    const result = await fetcher()
    if (onTick) onTick(result)
    if (!shouldStop || shouldStop(result)) return result
    await sleep(interval)
  }
}

/** Convenience: poll a JSON endpoint until predicate matches. */
export function pollEndpoint(path, opts = {}) {
  return pollUntil(() => apiGet(path), opts)
}
