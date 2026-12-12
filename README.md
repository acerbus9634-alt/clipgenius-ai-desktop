# ClipGenius AI — Desktop 🎬

**Long video → viral short clips, as a Windows desktop app.**

This repo packages the ClipGenius AI editor as an **Electron desktop application**:
a native window + splash screen that discovers your local Python/FFmpeg toolchain,
boots the FastAPI engine on a free port, and loads the full editor — single origin,
no CORS, no manual server juggling.

It also ships the **Desktop Pro** feature extensions on top of the original web app:

| Area | Desktop Pro additions |
|---|---|
| Export | **MP4 · GIF · MP3 · WAV** picker, GIF fps/width controls, per-format preview + download |
| Transcription | **Word-level transcript panel** — click any word to seek, search, active-word highlight |
| Audio | **Beat detection** (BPM + beat markers drawn on the timeline) |
| Animation | **Keyframe engine** — scale/position/rotation/opacity tracks with easing (linear, ease-in, ease-out, ease-in-out), drag-to-edit diamonds |
| Preview | **Safe-zone overlays** (action-safe, title-safe, rule-of-thirds, center cross) |
| Timeline | Multi-track lanes, color-coded keyframe lane, magnetic snap toggle |

The keyframe exporter compiles tracks into ffmpeg `zoompan` / `rotate` / `geq` /
`overlay` filter expressions — animation is baked in at render time, verified by
pixel-diff tests (motion, opacity bleed-through, transparent rotation corners,
no audio retime).

## Layout

```
.
├── launcher.js            # backend/python discovery + uvicorn lifecycle (pure Node, unit-tested)
├── main.js                # Electron main process → dark splash with live status → editor window
├── preload.js             # contextBridge (no nodeIntegration in the renderer)
├── splash.html            # startup status UI
├── test_launcher.js       # headless launcher proof (no Electron needed)
├── package.json
└── app/                   # the full ClipGenius project (backend + frontend)
    ├── backend/           # FastAPI · Whisper · OpenCV · FFmpeg renderer
    │   └── tests/         # 11-step regression + step12 (extended) + step13 (keyframes)
    ├── frontend/          # React + Vite editor UI
    ├── .env.example       # copy to .env to add your Gemini key (optional)
    └── uploads/ clips/ exports/ thumbs/   # runtime data (git-ignored, recreated on demand)
```

## Requirements

- **Windows** · **Node.js 18+** · **Python 3.10+** · **FFmpeg** (`winget install Gyan.FFmpeg`)
- Python deps: `pip install -r app/backend/requirements.txt`
  (the launcher also detects missing deps and offers a first-run repair)

## Quick start

```powershell
# 1. build the UI once
cd app/frontend
npm install
npm run build
cd ..\..

# 2. run the desktop app
npm install
npm start
```

The splash screen shows live status (backend discovery → python check →
uvicorn boot → healthy) and then opens the editor.

Optional AI mode — copy `app\.env.example` to `app\.env` and paste your
`GEMINI_API_KEY`. Without it everything runs in the offline fallback mode.
**Never commit `.env`.**

## Tests

```powershell
node test_launcher.js                          # launcher: discovery + uvicorn + SPA (7 checks)

cd app
python backend\tests\run_all.py               # 11-step pipeline regression
python backend\tests\dryrun_step12_extended.py # beats · transcript · gif/wav/mp3 exports
python backend\tests\dryrun_step13_keyframes.py# keyframed export animation proofs
```

All three suites are green on this build.

## Related

The original website project lives in its own repository and is untouched by this
one. This repo = desktop shell + the extended editor.
