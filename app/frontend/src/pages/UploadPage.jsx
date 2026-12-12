import { useCallback, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  CheckCircle2,
  FileVideo,
  Film,
  UploadCloud,
  X,
} from 'lucide-react'
import { uploadFile } from '../lib/api.js'
import { formatBytes, formatDuration } from '../lib/format.js'
import { useToast } from '../components/Toasts.jsx'
import { Badge, ProgressBar } from '../components/ui.jsx'

const ACCEPTED_EXT = ['mp4', 'mov', 'mkv', 'webm']
const ACCEPTED_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/x-matroska',
  'video/webm',
  'video/x-m4v',
  'application/octet-stream', // some OS/browser combos send this for .mkv
]
const MAX_BYTES = 2 * 1024 * 1024 * 1024 // 2 GB

function validateFile(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase()
  const extOk = ACCEPTED_EXT.includes(ext)
  const typeOk = file.type === '' || ACCEPTED_TYPES.includes(file.type)
  if (!extOk || !typeOk) {
    return `“${file.name}” is not a supported video. Use MP4, MOV, MKV or WebM.`
  }
  if (file.size > MAX_BYTES) {
    return `File is too large (${formatBytes(file.size)}). Maximum is ${formatBytes(MAX_BYTES)}.`
  }
  if (file.size === 0) return 'That file is empty.'
  return null
}

export default function UploadPage() {
  const navigate = useNavigate()
  const toast = useToast()
  const inputRef = useRef(null)
  const objectUrlRef = useRef(null)

  const [file, setFile] = useState(null)
  const [dragging, setDragging] = useState(false)
  const [progress, setProgress] = useState(0)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)

  const pickFile = useCallback(
    (next) => {
      if (!next) return
      const err = validateFile(next)
      if (err) {
        setError(err)
        toast.error(err)
        return
      }
      setError(null)
      setResult(null)
      setProgress(0)
      setFile(next)
    },
    [toast],
  )

  const onDrop = useCallback(
    (e) => {
      e.preventDefault()
      setDragging(false)
      const dropped = e.dataTransfer?.files?.[0]
      pickFile(dropped)
    },
    [pickFile],
  )

  const startUpload = useCallback(async () => {
    if (!file || uploading) return
    setUploading(true)
    setProgress(0)
    setError(null)
    try {
      const res = await uploadFile(file, {
        onProgress: (pct) => setProgress(pct),
      })
      setResult(res)
      setProgress(100)
      toast.success(`Uploaded ${res.filename} — analyzing next!`)
      setTimeout(() => navigate(`/generate/${res.id}`), 700)
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
      setUploading(false)
    }
  }, [file, uploading, navigate, toast])

  const reset = () => {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    objectUrlRef.current = null
    setFile(null)
    setResult(null)
    setProgress(0)
    setError(null)
    setUploading(false)
  }

  // Local preview of the selected file (object URL created once per file)
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file])

  return (
    <div className="animate-fade-in mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Upload a video</h1>
        <p className="mt-1 text-sm text-[var(--muted-foreground)]">
          Drop a long-form video and ClipGenius will transcribe it, find the hooks and cut
          ranked clips.
        </p>
      </div>

      {/* ---------- Drop zone ---------- */}
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => !uploading && inputRef.current?.click()}
        className={`relative flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 py-14 text-center transition ${
          dragging
            ? 'border-[var(--accent)] bg-[var(--accent)]/5 scale-[1.01]'
            : 'border-[var(--border)] bg-[var(--card)] hover:border-[var(--primary)] hover:bg-[var(--card-2)]'
        } ${uploading ? 'pointer-events-none opacity-70' : ''}`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".mp4,.mov,.mkv,.webm,video/*"
          className="hidden"
          onChange={(e) => pickFile(e.target.files?.[0])}
        />
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--primary)]/15">
          <UploadCloud size={26} className="text-[var(--primary)]" />
        </span>
        <div>
          <p className="font-semibold">
            {dragging ? 'Release to select' : 'Drag & drop your video here'}
          </p>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            or <span className="text-[var(--accent)] underline underline-offset-2">browse files</span>
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-1.5">
          {ACCEPTED_EXT.map((ext) => (
            <Badge key={ext} className="border-[var(--border)] bg-[var(--card-2)] uppercase text-[var(--muted-foreground)]">
              .{ext}
            </Badge>
          ))}
          <Badge className="border-[var(--border)] bg-[var(--card-2)] text-[var(--muted-foreground)]">
            max {formatBytes(MAX_BYTES)}
          </Badge>
        </div>
      </div>

      {/* ---------- Error ---------- */}
      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <p className="flex-1">{error}</p>
          <button onClick={reset} className="font-medium underline underline-offset-2">
            dismiss
          </button>
        </div>
      )}

      {/* ---------- Selected file / progress ---------- */}
      {file && (
        <div className="panel animate-fade-in overflow-hidden">
          <div className="flex items-center gap-3 p-4">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)]/10">
              <FileVideo size={20} className="text-[var(--accent)]" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium" title={file.name}>
                {file.name}
              </p>
              <p className="text-xs text-[var(--muted-foreground)]">
                {formatBytes(file.size)} · {file.type || 'video'}
              </p>
            </div>
            {!uploading && (
              <button onClick={reset} className="btn btn-ghost !px-2.5" aria-label="Remove file">
                <X size={15} />
              </button>
            )}
          </div>

          {previewUrl && !result && (
            <div className="border-t border-[var(--border)] bg-black/40 p-4">
              <video
                key={previewUrl}
                src={previewUrl}
                controls
                muted
                className="mx-auto max-h-56 w-full rounded-lg"
              />
            </div>
          )}

          {(uploading || result) && (
            <div className="border-t border-[var(--border)] p-4">
              <ProgressBar
                value={progress}
                label={result ? 'Upload complete' : 'Uploading…'}
                sublabel={
                  result
                    ? 'Probing metadata and generating thumbnail'
                    : progress >= 100
                      ? 'Processing on the server…'
                      : undefined
                }
                accent={result ? 'var(--success)' : 'var(--primary)'}
              />
              {result && (
                <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                  {[
                    ['Duration', formatDuration(result.duration)],
                    ['Resolution', `${result.width}×${result.height}`],
                    ['FPS', (result.fps ?? 0).toFixed(1)],
                    ['Audio', result.has_audio ? 'Yes' : 'No'],
                  ].map(([k, v]) => (
                    <div key={k} className="rounded-lg bg-[var(--card-2)] px-2.5 py-2">
                      <p className="text-[var(--muted-foreground)]">{k}</p>
                      <p className="mono mt-0.5 font-semibold">{v}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] px-4 py-3">
            <span className="flex items-center gap-1.5 text-xs text-[var(--muted-foreground)]">
              {result ? (
                <>
                  <CheckCircle2 size={13} className="text-[var(--success)]" /> Ready — redirecting
                  to clip generation
                </>
              ) : (
                <>
                  <Film size={13} /> Your file is uploaded directly to the backend
                </>
              )}
            </span>
            <button
              onClick={startUpload}
              disabled={uploading || !!result}
              className="btn btn-primary"
            >
              {uploading ? `Uploading ${progress}%` : 'Upload & generate clips'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
