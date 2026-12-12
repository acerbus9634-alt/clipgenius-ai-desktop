# ClipGenius AI — Frontend

Dark SaaS UI for ClipGenius AI: upload a long video, let AI find the highlights,
tune them in a 4-zone NLE editor, and export ready-to-post clips.

**Stack:** Vite + React 18 (JavaScript) · React Router v6 · Tailwind CSS v4 · lucide-react

## Requirements

- Node 18+
- The FastAPI backend running on `http://127.0.0.1:8000` (see `../API_CONTRACT.md`)

## Run

> On Windows PowerShell, `npm.ps1` is blocked — always use `npm.cmd`.

```powershell
cd "C:\Users\Lenovo\Documents\Default Project\frontend"

# install dependencies (first time)
npm.cmd install

# dev server → http://localhost:5173  (proxies /api and /media → 127.0.0.1:8000)
npm.cmd run dev

# production build → dist/
npm.cmd run build

# preview the production build on port 5173
npm.cmd run preview
```

The backend must be started separately, e.g.:

```powershell
cd "C:\Users\Lenovo\Documents\Default Project\backend"
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

## Routes

| Route | Page |
| --- | --- |
| `/` | Dashboard — health badge, stats, recent projects |
| `/upload` | Drag & drop upload with real XHR progress |
| `/generate/:videoId` | Target duration → analysis job polling → ranked clips |
| `/editor/:videoId` | 4-zone NLE editor (presets · preview · timeline · properties + AI) |

Query params for the editor: `/editor/:videoId?clip=<clipId>&start=12.4&end=42.4`

## Project structure

```
src/
├── App.jsx                 # routes + layout
├── main.jsx                # entry (Router + ToastProvider)
├── index.css               # Tailwind v4 import + design tokens (CSS variables)
├── components/
│   ├── Navbar.jsx          # app name + Dashboard/Upload links
│   ├── Toasts.jsx          # toast context (success/error/warning/info)
│   └── ui.jsx              # skeletons, empty/error states, progress bar, badges
├── lib/
│   ├── api.js              # fetch wrapper (JSON + {detail} errors), XHR upload, poller
│   ├── hooks.js            # useAsync, usePoll (1.5s), debounced callback, element size
│   └── format.js           # duration/bytes/date helpers, platform badge styles
├── editor/
│   ├── state.js            # canonical EditProjectState + immutable path setter
│   ├── PreviewStage.jsx    # aspect viewport, filters, background layer, overlays
│   ├── Timeline.jsx        # trim handles, segments, overlay blocks, playhead
│   ├── PropertiesPanel.jsx # every EditProjectState field
│   ├── AiAssistant.jsx     # /api/ai-suggestions + /api/ai-chat
│   └── ExportModal.jsx     # /api/export + 1.5s polling + download
└── pages/
    ├── Dashboard.jsx
    ├── UploadPage.jsx
    ├── GeneratorPage.jsx
    ├── EditorPage.jsx
    └── NotFound.jsx
```

## Notes

- All edit-state changes are **debounced 500ms** before `POST /api/edit` — sliders never hit the backend per tick.
- Job / export polling uses a `usePoll` helper at a **1.5s interval**.
- Design tokens live in `src/index.css` (`--background`, `--card`, `--primary`, …) and are used via Tailwind arbitrary values such as `bg-[var(--card)]`.
