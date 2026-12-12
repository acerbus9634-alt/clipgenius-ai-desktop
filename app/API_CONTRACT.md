# ClipGenius AI — API Contract (source of truth)

Base URL in dev: frontend `http://localhost:5173` proxies `/api` and `/media` → `http://127.0.0.1:8000`.
All JSON uses camelCase on the wire. Errors: `{ "detail": "<message>" }` with proper HTTP status.

## Media URLs (Range-capable static serving)
- `/media/uploads/<file>` — original source videos
- `/media/clips/<file>` — generated short clips
- `/media/exports/<file>` — final rendered exports
- `/media/thumbs/<file>` — thumbnails (jpg/png)

## Endpoints

### GET /api/health
```json
{ "status": "ok", "ffmpeg": true, "whisper": false, "gemini": false,
  "ai_mode": "fallback", "version": "1.0.0" }
```
`ai_mode` = `"gemini"` if GEMINI_API_KEY set and reachable, else `"fallback"`.

### GET /api/stats
```json
{ "processed": 12, "clips_generated": 37 }
```

### GET /api/videos
Recent projects for dashboard, newest first:
```json
[ { "id": "uuid", "filename": "talk.mp4", "duration": 634.2, "width": 1920, "height": 1080,
    "status": "ready", "clip_count": 3, "created_at": "2026-01-01T12:00:00",
    "thumbnail_url": "/media/thumbs/uuid.jpg" } ]
```

### POST /api/upload  (multipart field `file`)
Returns immediately after metadata probe:
```json
{ "id": "uuid", "filename": "talk.mp4", "duration": 634.2, "width": 1920, "height": 1080,
  "fps": 30.0, "has_audio": true, "thumbnail_url": "/media/thumbs/uuid.jpg",
  "size_bytes": 104857600, "status": "ready" }
```
Rejects non-video/corrupt files with 400 + `detail`.

### GET /api/video/{id}
Same object as upload response + `"status"` (`ready|analyzing|done|error`).

### POST /api/analyze/{id}
Body: `{ "target_duration": 30 }` (15|30|45|60, default 30).
Kicks background job (transcribe → scenes → score → cut clips). Returns:
```json
{ "job_id": "uuid" }
```

### GET /api/jobs/{job_id}
```json
{ "id": "uuid", "status": "queued|running|done|error",
  "progress": 0-100, "stage": "Transcribing audio…", "message": "" }
```
Frontend polls every 1.5s until done/error.

### GET /api/clips/{id}   (`id` = video id)
```json
{ "video_id": "uuid", "target_duration": 30, "analysis_mode": "gemini|fallback",
  "clips": [
    { "id": "clip-uuid", "title": "Why most startups fail", "start": 12.4, "end": 42.4,
      "duration": 30.0, "score": 0.91, "highlight_reason": "Question hook + high speech energy",
      "suggested_platform": "TikTok", "thumbnail_url": "/media/clips/clip-uuid.jpg",
      "video_url": "/media/clips/clip-uuid.mp4", "source_label": "Gemini Transcript Analysis" }
  ] }
```
`source_label` = "Gemini Transcript Analysis" when analysis_mode=="gemini", else "Heuristic Fallback".

### POST /api/generate-clips/{id}
Body: `{ "target_duration": 60 }` → `{ "job_id": "uuid" }`. Reuses cached transcript/scenes.

### POST /api/edit
Body: full EditProjectState (below). Persists state server-side, returns `{ "ok": true }`.
Stateless otherwise — no FFmpeg runs here.

### POST /api/ai-suggestions
Body: `{ "state": EditProjectState, "clip": {…clip object or null} }` →
```json
{ "suggestions": [
  { "id": "s1", "problem": "16:9 frame with empty side bars on vertical platforms",
    "recommendation": "Convert to 9:16 with blurred background",
    "reason": "Vertical feeds penalize letterboxed video",
    "auto_apply": true, "mutation": { "op": "set_aspect", "aspect": "9:16" } } ] }
```
`mutation` is from a whitelist: `set_aspect`, `set_background`, `set_brightness`, `set_contrast`,
`set_saturation`, `set_bold_subtitles`, `set_subtitles_enabled`, `set_quality`, `enable_blur_bg`.

### POST /api/apply-suggestion
Body: `{ "state": EditProjectState, "mutation": {…} }` → `{ "state": EditProjectState }`
Server validates mutation against whitelist (Pydantic) — unknown ops → 400.

### POST /api/export
Body: `{ "state": EditProjectState }` → `{ "export_id": "uuid" }` (renders in background).

### GET /api/export/{export_id}
```json
{ "id": "uuid", "status": "queued|running|done|error", "progress": 0-100,
  "url": "/media/exports/uuid.mp4", "message": "" }
```

### POST /api/ai-chat   (optional rule-based command parser, must work offline)
Body: `{ "state": EditProjectState, "message": "make background blurred" }`
→ `{ "reply": "Done — background set to blurred.", "state": EditProjectState }`

## EditProjectState (canonical JSON)
```json
{
  "video_id": "uuid-or-null",
  "source": { "path": "/abs/uploads/uuid.mp4", "duration": 634.2 },
  "trim": { "start": 12.4, "end": 42.4 },
  "segments": [ { "start": 12.4, "end": 42.4 } ],
  "aspect": "9:16" | "16:9" | "1:1",
  "background": { "mode": "blur"|"color"|"image"|"none", "color": "#101014",
                  "image_path": null, "blur": 24 },
  "transform": { "scale": 1.0, "x_offset": 0.0, "y_offset": 0.0 },
  "filters": { "brightness": 0.0, "contrast": 1.0, "saturation": 1.0, "blur": 0.0, "speed": 1.0 },
  "text_overlays": [ { "id": "t1", "text": "HOOK", "x": 0.5, "y": 0.12, "size": 48,
                       "color": "#ffffff", "bold": true, "start": 0.0, "end": 5.0 } ],
  "subtitles": { "enabled": false,
                 "style": { "font": "Arial", "size": 32, "color": "#ffffff",
                            "outline": true, "highlight": "#ffd60a" } },
  "audio": { "original_gain": 1.0, "muted": false, "music_path": null,
             "music_offset": 0.0, "music_gain": 0.5, "fade_in": 0.0, "fade_out": 0.0 },
  "quality": "1080p" | "720p",
  "crf": 23
}
```

## Target durations
15 | 30 | 45 | 60 seconds. At least 3 ranked non-overlapping clips when source allows.
