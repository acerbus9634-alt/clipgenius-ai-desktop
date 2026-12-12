import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Generic async-fetch hook with loading / error / data states.
 * @param {() => Promise<any>} fn
 * @param {any[]} deps
 * @param {{enabled?: boolean, initialData?: any}} options
 */
export function useAsync(fn, deps = [], options = {}) {
  const { enabled = true, initialData = null } = options
  const [data, setData] = useState(initialData)
  const [loading, setLoading] = useState(enabled)
  const [error, setError] = useState(null)
  const fnRef = useRef(fn)
  fnRef.current = fn

  const run = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const result = await fnRef.current()
      setData(result)
      return result
    } catch (err) {
      setError(err)
      return undefined
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!enabled) {
      setLoading(false)
      return
    }
    let alive = true
    // note: run() itself is stable; deps trigger re-run below
    ;(async () => {
      const result = await run()
      if (!alive) return
      void result
    })()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ...deps])

  return { data, loading, error, run, setData }
}

/**
 * Poll a URL every `interval` ms while `enabled`.
 * @param {string|null} url  endpoint to poll (null disables)
 * @param {(data:any)=>boolean} shouldStop  return true to stop polling
 * @param {{interval?: number, enabled?: boolean, onTick?: (d:any)=>void}} options
 */
export function usePoll(url, { interval = 1500, enabled = true, shouldStop, onTick } = {}) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [polling, setPolling] = useState(false)
  const shouldStopRef = useRef(shouldStop)
  shouldStopRef.current = shouldStop
  const onTickRef = useRef(onTick)
  onTickRef.current = onTick

  const stop = useCallback(() => setPolling(false), [])

  useEffect(() => {
    if (!url || !enabled) {
      setPolling(false)
      return undefined
    }
    let cancelled = false
    let timer = null
    setPolling(true)

    const tick = async () => {
      if (cancelled) return
      try {
        const res = await fetch(url).then((r) => {
          if (!r.ok) return r.json().then((j) => Promise.reject(new Error(j?.detail || `HTTP ${r.status}`)))
          return r.json()
        })
        if (cancelled) return
        setData(res)
        setError(null)
        onTickRef.current?.(res)
        const done = shouldStopRef.current ? shouldStopRef.current(res) : false
        if (done) {
          setPolling(false)
          return
        }
      } catch (err) {
        if (cancelled) return
        setError(err)
        // keep polling through transient errors, but back off slightly
      }
      if (!cancelled) timer = setTimeout(tick, interval)
    }

    tick()
    return () => {
      cancelled = true
      setPolling(false)
      if (timer) clearTimeout(timer)
    }
  }, [url, enabled, interval])

  return { data, error, polling, stop, setData }
}

/**
 * Debounce a value.
 */
export function useDebouncedValue(value, delay = 500) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(t)
  }, [value, delay])
  return debounced
}

/**
 * Stable debounced callback — latest callback identity is always used,
 * but invocations are coalesced to at most one per `delay` ms.
 */
export function useDebouncedCallback(callback, delay = 500) {
  const cbRef = useRef(callback)
  cbRef.current = callback
  const timerRef = useRef(null)

  const debounced = useCallback(
    (...args) => {
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => cbRef.current(...args), delay)
    },
    [delay],
  )

  const flush = useCallback((...args) => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
    cbRef.current(...args)
  }, [])

  const cancel = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
  }, [])

  useEffect(() => cancel, [cancel])

  return Object.assign(debounced, { flush, cancel })
}

/** Measure an element's box (for scaling text overlays in the preview). */
export function useElementSize() {
  const ref = useRef(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const update = () =>
      setSize({ width: el.clientWidth, height: el.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, size]
}
