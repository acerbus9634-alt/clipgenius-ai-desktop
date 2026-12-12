# ClipGenius AI 🎬

**Long video → viral short clips.** A Windows-local AI video editing MVP built with
React + FastAPI + FFmpeg + Whisper + Gemini (with a fully offline fallback).

Upload a long recording (podcast, talk, webinar, gameplay), and ClipGenius finds the
best 15/30/45/60-second moments, cuts real playable MP4 clips, and lets you fine-tune
them in a browser NLE with 9:16/16:9/1:1 reframing, blurred backgrounds, styled
subtitles, music mixing — then render a platform-ready export.

## Architecture

```
React (Vite, port 5173)  ──proxy /api,/media──▶  FastAPI (port 8000)
                                                   │
        ┌──────────────────────────────────────────┼─────────────────────────┐
        ▼                    ▼                     ▼                         ▼
   SQLite (WAL)        faster-whisper         OpenCV scene            FFmpeg render
   videos/clips/       speech → text          cuts @2 FPS             filter_complex
   jobs/exports/       (RMS fallback)         (ffmpeg fallback)        (9 render cases)
        │
        ▼
 Moment scoring ── GEMINI_API_KEY set? ── yes ──▶ Gemini structured JSON
                          │ no / API error
                          ▼
                  Rule-based heuristic (speech rate, hooks, energy, scene alignment)
```

Every AI path emits the **same output contract**, so the UI never special-cases modes.

## Features

| Area | What works |
|---|---|
| Upload | MP4/MOV/MKV/WebM, streamed to disk, ffprobe validation, instant thumbnail |
| Analysis | Whisper transcription, scene-cut detection, energy envelopes — all cached |
| Clip discovery | Gemini API **or** offline heuristic; ≥3 ranked non-overlapping clips |
| Cutting | Frame-accurate FFmpeg re-encode, snapped to pauses/scene boundaries |
| Editor | 4-zone NLE: presets / live preview / multi-track timeline / properties + AI |
| Reframe | 9:16, 16:9, 1:1 with blur / solid-color / image backgrounds |
| Captions | Burned-in `.ass` subtitles + timed text overlays (Windows-safe) |
| Audio | Gain, mute, music track with offset + fades, amix, atempo speed |
| AI copilot | Suggestion cards with whitelisted mutations + offline command chat |
| Export | Background render, live progress %, Range-capable download |

## Prerequisites (Windows)

1. **Python 3.10+** — `python --version`
2. **Node.js 18+** — `node -v`
3. **FFmpeg** — `winget install Gyan.FFmpeg` (then reopen your terminal)

## Quick start

> **First time?** Follow the step-by-step **[SETUP_GUIDE.md](SETUP_GUIDE.md)** —
> VS Code setup, Gemini API key, running the app, and pushing to GitHub.

```powershell
# 1. Backend
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000

# 2. Frontend (new terminal)
cd frontend
npm install
npm run dev
```

Or simply run **`start_dev.ps1`** to launch both servers.

Open **http://localhost:5173**

### Optional: Gemini mode

```powershell
copy .env.example .env      # then paste your key
# or set it for the session:
$env:GEMINI_API_KEY = "your-key-here"
```

Without a key everything still works in **Local Fallback Mode** (the dashboard
shows which mode is active).

## Deploy to Render (live URL, free tier)

The repo ships with a `Dockerfile` + `render.yaml` blueprint:

1. Push the repo to GitHub (must include `Dockerfile`, `.dockerignore`, `render.yaml`).
2. [render.com](https://render.com) → **New → Blueprint** → connect the repo.
   Render reads `render.yaml` and builds the image (Python 3.12 + FFmpeg + the
   built React app — FastAPI serves it on one origin, so no CORS/proxy config).
3. First deploy takes ~5–10 min (deps + Whisper `base` model are baked in).
4. **clipgenius-ai → Environment → Add `GEMINI_API_KEY`** (a secret — never
   committed). Without it the app still runs in Local Fallback Mode.

Free-plan caveats: disk is ephemeral (uploads/DB reset on redeploy), the service
sleeps after ~15 min idle (~30–60 s wake-up). For persistence, uncomment the
`disk` block in `render.yaml` and set `DATA_DIR=/data` (paid plan).

## API

Full contract: [`API_CONTRACT.md`](API_CONTRACT.md) · Interactive docs: `http://127.0.0.1:8000/docs`

Key endpoints:

```
GET  /api/health                 POST /api/upload
POST /api/analyze/:id            GET  /api/jobs/:id
GET  /api/clips/:id              POST /api/generate-clips/:id
POST /api/edit                   POST /api/ai-suggestions
POST /api/apply-suggestion       POST /api/ai-chat
POST /api/export                 GET  /api/export/:id
GET  /media/<folder>/<file>      (Range/206-capable)
```

## Testing

Every pipeline step has a dry-run script (they generate their own fixtures with
FFmpeg `lavfi` — no external media needed):

```powershell
cd backend
python tests\run_all.py              # run ALL 11 steps in order (~2 min)

# or individually:
python tests\dryrun_step1_db.py          # SQLite layer
python tests\dryrun_step2_metadata.py    # ffprobe + thumbnail + ingest
python tests\dryrun_step3_transcriber.py # WAV extract + Whisper + RMS fallback
python tests\dryrun_step4_scene.py       # scene cuts @2 FPS
python tests\dryrun_step5_analyzers.py   # heuristic + Gemini validation
python tests\dryrun_step6_clipper.py     # snapping + real subclip cutting
python tests\dryrun_step7_renderer.py    # 9 export render cases
python tests\dryrun_step8_api.py         # every REST endpoint end-to-end
python tests\dryrun_step9_multiclip.py   # 3+ ranked clips from a 70s source
python tests\dryrun_step10_edgecases.py  # silent video, empty trim, music-only audio
python tests\dryrun_step11_gemini_mock.py # Gemini API path with mocked HTTP (no key)

# against a live server (start uvicorn in another terminal first):
python tests\e2e_live.py                 # full user journey over HTTP
```

## Project layout

```
ClipGenius/
├── API_CONTRACT.md          # wire format (source of truth)
├── start_dev.ps1            # 1-click Windows dev launcher
├── Dockerfile               # cloud image: Python + FFmpeg + built React
├── render.yaml              # Render blueprint (one-click deploy)
├── .env.example
├── backend/
│   ├── requirements.txt
│   ├── app/
│   │   ├── main.py          # FastAPI routes + Range media serving
│   │   ├── config.py        # paths, ffmpeg discovery, AI mode
│   │   ├── edit_state.py    # Pydantic state + whitelist mutations + chat parser
│   │   ├── models/db.py     # SQLite WAL
│   │   ├── ai/              # transcriber, gemini_analyzer, heuristic, assistant
│   │   └── video_processing/# metadata, scene_detect, clipper, renderer
│   └── tests/dryrun_*.py    # per-step verification scripts
├── frontend/                # React + Vite + Tailwind
├── uploads/ clips/ exports/ thumbs/
```

## Senior-engineer guardrails baked in

- Preview edits **only** in the browser — FFmpeg runs once, on final export.
- AI output validated against a **whitelist of state mutations** (Pydantic) —
  a hallucinated command can never corrupt the editor state.
- Bounded worker pool (`max_workers=2`) + SQLite WAL → no lock contention.
- Path-traversal guards on every file write and media read.
- Transcript/scene caching → changing 30s → 60s regenerates in seconds, not minutes.
