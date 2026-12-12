"""ClipGenius AI — FastAPI application (all endpoints from API_CONTRACT.md)."""
import json
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from fastapi import BackgroundTasks, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel

from . import config
from .edit_state import (ALLOWED_OPS, EditProjectState, Mutation, apply_mutation)
from .models import db
from .ai import assistant, beats as beat_detect, gemini_analyzer, heuristic_analyzer, transcriber
from .video_processing import clipper, metadata, renderer, scene_detect

app = FastAPI(title="ClipGenius AI", version=config.APP_VERSION)

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS + ["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

db.init_db()
# bounded pool: heavy video jobs never stampede the machine (see blueprint tip)
executor = ThreadPoolExecutor(max_workers=2)


# --------------------------------------------------------------------------- #
# helpers
# --------------------------------------------------------------------------- #
def _set_job(job_id: str, **fields) -> None:
    db.update("jobs", "id", job_id, **fields)


def _new_job(kind: str, video_id: str) -> str:
    job_id = str(uuid.uuid4())
    db.insert("jobs", {"id": job_id, "kind": kind, "video_id": video_id,
                       "status": "queued", "progress": 0, "stage": "Queued…"})
    return job_id


def _run_analysis(job_id: str, video_id: str, target: int) -> None:
    """Transcribe -> scenes -> score (Gemini or fallback) -> cut clips."""
    try:
        _set_job(job_id, status="running", progress=5, stage="Reading video…")
        vid = db.get("videos", "id", video_id)
        if not vid:
            raise RuntimeError("video not found")
        src = Path(vid["path"])
        duration = float(vid["duration"])

        _set_job(job_id, progress=15, stage="Extracting audio & transcribing…")
        ta = transcriber.analyze_audio(video_id, src, bool(vid["has_audio"]))

        _set_job(job_id, progress=45, stage="Detecting scene changes…")
        scenes = db.get("scenes", "video_id", video_id)
        cuts = json.loads(scenes["cuts"]) if scenes and scenes.get("cuts") else []
        if not cuts:
            cuts = scene_detect.detect_cuts(src, duration)
            db.insert("scenes", {"video_id": video_id, "cuts": json.dumps(cuts)})

        _set_job(job_id, progress=60, stage="Scoring moments…")
        mode, source_label = "fallback", "Heuristic Fallback"
        candidates: list[dict] = []
        if gemini_analyzer.available() and ta["segments"]:
            try:
                candidates = gemini_analyzer.analyze(
                    duration, ta["segments"], cuts, target, top_k=3)
                mode, source_label = "gemini", "Gemini Transcript Analysis"
            except Exception as e:  # noqa: BLE001 - any API failure -> local fallback
                print(f"[analyze] Gemini failed ({e}); falling back to rules")
        if not candidates:
            candidates = heuristic_analyzer.score_windows(
                duration, ta["segments"], ta["rms"], cuts, target, top_k=3)
            mode, source_label = "fallback", "Heuristic Fallback"

        _set_job(job_id, progress=75, stage=f"Cutting {len(candidates)} clips with FFmpeg…")
        clipper.prune_clips(video_id)
        rows = clipper.select_and_cut(video_id, candidates, target,
                                      ta["segments"], cuts, mode, source_label)
        if not rows:
            raise RuntimeError("no clips could be cut from this video")

        db.update("videos", "id", video_id, status="done")
        _set_job(job_id, status="done", progress=100, stage="Done",
                 message=f"{len(rows)} clips generated")
    except Exception as e:  # noqa: BLE001 - surface any failure to the UI
        db.update("videos", "id", video_id, status="error")
        _set_job(job_id, status="error", stage="Failed", message=str(e)[:500])


def _run_export(job_id: str, export_id: str, state: dict, fmt: str = "mp4",
                gif_fps: int = 12, gif_width: int = 480) -> None:
    try:
        db.update("exports", "id", export_id, status="running", progress=2,
                  updated_at=db.now())
        out = renderer.run_export(
            state, export_id,
            on_progress=lambda p: db.update("exports", "id", export_id,
                                            progress=p, updated_at=db.now()),
            fmt=fmt, gif_fps=gif_fps, gif_width=gif_width)
        rel = f"/media/exports/{out.name}"
        db.update("exports", "id", export_id, status="done", progress=100,
                  path=str(out), message="ok")
        _set_job(job_id, status="done", progress=100, stage="Done", message=rel)
    except Exception as e:  # noqa: BLE001
        db.update("exports", "id", export_id, status="error", message=str(e)[:500])
        _set_job(job_id, status="error", stage="Failed", message=str(e)[:500])


# --------------------------------------------------------------------------- #
# health / stats / videos
# --------------------------------------------------------------------------- #
class Health(BaseModel):
    status: str
    ffmpeg: bool
    whisper: bool
    gemini: bool
    ai_mode: str
    version: str


@app.get("/api/health", response_model=Health)
def health() -> Health:
    try:
        __import__("faster_whisper")
        whisper_ok = True
    except Exception:  # noqa: BLE001
        whisper_ok = False
    return Health(status="ok", ffmpeg=bool(config.FFMPEG_BIN), whisper=whisper_ok,
                  gemini=gemini_analyzer.available(), ai_mode=config.ai_mode(),
                  version=config.APP_VERSION)


@app.get("/api/stats")
def stats() -> dict:
    return {"processed": db.count("videos"), "clips_generated": db.count("clips")}


def _video_out(v: dict) -> dict:
    return {
        "id": v["id"], "filename": v.get("orig_name") or v["filename"],
        "duration": v["duration"], "width": v["width"], "height": v["height"],
        "fps": v.get("fps", 0), "has_audio": bool(v.get("has_audio")),
        "size_bytes": v.get("size_bytes", 0), "status": v.get("status", "ready"),
        "thumbnail_url": v.get("thumb") or "",
        "clip_count": db.query("SELECT COUNT(*) c FROM clips WHERE video_id=?",
                               (v["id"],))[0]["c"],
        "created_at": v.get("created_at"),
    }


@app.get("/api/videos")
def list_videos() -> list[dict]:
    rows = db.query("SELECT * FROM videos ORDER BY created_at DESC LIMIT 50")
    return [_video_out(r) for r in rows]


@app.get("/api/video/{video_id}")
def get_video(video_id: str) -> dict:
    v = db.get("videos", "id", video_id)
    if not v:
        raise HTTPException(404, "video not found")
    return _video_out(v)


# --------------------------------------------------------------------------- #
# upload
# --------------------------------------------------------------------------- #
@app.post("/api/upload")
async def upload(file: UploadFile = File(...)) -> dict:
    name = file.filename or "video.mp4"
    try:
        row = metadata.ingest(name, file.file)
    except metadata.VideoValidationError as e:
        raise HTTPException(400, str(e))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(500, f"upload failed: {e}")
    return _video_out(row)


# --------------------------------------------------------------------------- #
# analysis jobs
# --------------------------------------------------------------------------- #
class AnalyzeBody(BaseModel):
    target_duration: int = 30


@app.post("/api/analyze/{video_id}")
def analyze(video_id: str, body: AnalyzeBody | None = None) -> dict:
    if not db.get("videos", "id", video_id):
        raise HTTPException(404, "video not found")
    target = (body.target_duration if body else 30)
    if target not in (15, 30, 45, 60):
        raise HTTPException(400, "target_duration must be 15, 30, 45 or 60")
    job_id = _new_job("analyze", video_id)
    db.update("videos", "id", video_id, status="analyzing")
    executor.submit(_run_analysis, job_id, video_id, target)
    return {"job_id": job_id}


class GenerateBody(BaseModel):
    target_duration: int = 30


@app.post("/api/generate-clips/{video_id}")
def generate_clips(video_id: str, body: GenerateBody | None = None) -> dict:
    if not db.get("videos", "id", video_id):
        raise HTTPException(404, "video not found")
    target = (body.target_duration if body else 30)
    if target not in (15, 30, 45, 60):
        raise HTTPException(400, "target_duration must be 15, 30, 45 or 60")
    job_id = _new_job("generate", video_id)
    executor.submit(_run_analysis, job_id, video_id, target)
    return {"job_id": job_id}


@app.get("/api/jobs/{job_id}")
def job_status(job_id: str) -> dict:
    j = db.get("jobs", "id", job_id)
    if not j:
        raise HTTPException(404, "job not found")
    return {"id": j["id"], "status": j["status"], "progress": j["progress"],
            "stage": j["stage"] or "", "message": j["message"] or ""}


@app.get("/api/clips/{video_id}")
def get_clips(video_id: str) -> dict:
    if not db.get("videos", "id", video_id):
        raise HTTPException(404, "video not found")
    clips = clipper.get_clips(video_id)
    # most recent target duration used for this video
    target = 30
    if clips:
        target = int(clips[0].get("target_duration") or 30)
    mode = clips[0]["analysis_mode"] if clips else "fallback"
    return {"video_id": video_id, "target_duration": target,
            "analysis_mode": mode, "clips": clips}


@app.get("/api/transcript/{video_id}")
def get_transcript(video_id: str, words: int = 0) -> dict:
    """Cached segments + optional word-level timestamps (computed once, then cached)."""
    row = db.get("videos", "id", video_id)
    if not row:
        raise HTTPException(404, "video not found")
    t = transcriber.get_transcript(video_id) or {"segments": [], "mode": "none"}
    out = {"video_id": video_id, "segments": t.get("segments") or [],
           "mode": t.get("mode") or "none", "words": []}
    if words:
        out["words"] = transcriber.get_words(video_id, Path(row["path"]),
                                             bool(row["has_audio"]))
    return out


@app.get("/api/beats/{video_id}")
def get_beats(video_id: str) -> dict:
    """Beat markers + BPM for the timeline (energy-onset detection, cached)."""
    row = db.get("videos", "id", video_id)
    if not row:
        raise HTTPException(404, "video not found")
    res = beat_detect.get_beats(video_id, Path(row["path"]), bool(row["has_audio"]))
    return {"video_id": video_id, **res}


# --------------------------------------------------------------------------- #
# editor state
# --------------------------------------------------------------------------- #
class EditBody(BaseModel):
    state: EditProjectState


@app.post("/api/edit")
def save_edit(body: EditBody) -> dict:
    db.insert("edits", {"video_id": body.state.video_id or "_draft",
                        "state": body.state.model_dump_json()})
    return {"ok": True}


class SuggestionsBody(BaseModel):
    state: EditProjectState
    clip: dict | None = None


@app.post("/api/ai-suggestions")
def ai_suggestions(body: SuggestionsBody) -> dict:
    return {"suggestions": assistant.generate_suggestions(body.state, body.clip)}


class ApplyBody(BaseModel):
    state: EditProjectState
    mutation: Mutation


@app.post("/api/apply-suggestion")
def apply_suggestion(body: ApplyBody) -> dict:
    if body.mutation.op not in ALLOWED_OPS:
        raise HTTPException(400, f"op '{body.mutation.op}' is not allowed")
    try:
        new_state = apply_mutation(body.state, body.mutation)
    except ValueError as e:
        raise HTTPException(400, str(e))
    if body.state.video_id:
        db.insert("edits", {"video_id": body.state.video_id,
                            "state": new_state.model_dump_json()})
    return {"state": new_state}


class ChatBody(BaseModel):
    state: EditProjectState
    message: str


@app.post("/api/ai-chat")
def ai_chat(body: ChatBody) -> dict:
    new_state, reply = assistant.run_chat(body.state, body.message)
    return {"reply": reply, "state": new_state}


# --------------------------------------------------------------------------- #
# export
# --------------------------------------------------------------------------- #
class ExportBody(BaseModel):
    state: EditProjectState
    format: str = "mp4"          # mp4 | gif | mp3 | wav
    gif_fps: int = 12
    gif_width: int = 480


@app.post("/api/export")
def export(body: ExportBody, background: BackgroundTasks) -> dict:
    st = body.state
    fmt = (body.format or "mp4").lower()
    if fmt not in ("mp4", "gif", "mp3", "wav"):
        raise HTTPException(400, "format must be mp4, gif, mp3 or wav")
    if not st.video_id and not st.source.path:
        raise HTTPException(400, "state.video_id or state.source.path is required")
    if st.trim.end <= st.trim.start:
        raise HTTPException(400, "trim.end must be greater than trim.start")
    export_id = str(uuid.uuid4())
    db.insert("exports", {"id": export_id, "video_id": st.video_id or "",
                          "state": st.model_dump_json(), "status": "queued",
                          "progress": 0, "message": ""})
    job_id = _new_job("export", st.video_id or "")
    executor.submit(_run_export, job_id, export_id, st.model_dump(),
                    fmt, max(1, min(30, int(body.gif_fps))),
                    max(160, min(1280, int(body.gif_width))))
    return {"export_id": export_id}


@app.get("/api/export/{export_id}")
def export_status(export_id: str) -> dict:
    e = db.get("exports", "id", export_id)
    if not e:
        raise HTTPException(404, "export not found")
    url = f"/media/exports/{Path(e['path']).name}" if e.get("path") and e["status"] == "done" else None
    return {"id": e["id"], "status": e["status"], "progress": e["progress"],
            "url": url, "message": e["message"] or ""}


# --------------------------------------------------------------------------- #
# Range-capable media serving (HTML5 <video> needs 206 Partial Content)
# --------------------------------------------------------------------------- #
MEDIA_ROOTS = {
    "uploads": config.UPLOADS_DIR,
    "clips": config.CLIPS_DIR,
    "exports": config.EXPORTS_DIR,
    "thumbs": config.THUMBS_DIR,
}


def _range_response(path: Path, range_header: str | None):
    file_size = path.stat().st_size
    content_type = ("video/mp4" if path.suffix == ".mp4" else
                    "image/jpeg" if path.suffix in (".jpg", ".jpeg") else
                    "image/png" if path.suffix == ".png" else
                    "audio/wav" if path.suffix == ".wav" else
                    "application/octet-stream")
    if not range_header or not range_header.startswith("bytes="):
        return FileResponse(path, media_type=content_type)
    try:
        rng = range_header.replace("bytes=", "").split("-")
        start = int(rng[0]) if rng[0] else 0
        end = int(rng[1]) if len(rng) > 1 and rng[1] else file_size - 1
    except ValueError:
        return FileResponse(path, media_type=content_type)
    start = max(0, start)
    end = min(end, file_size - 1)
    if start > end:
        return JSONResponse({"detail": "invalid range"}, status_code=416)

    def iter_chunk():
        with open(path, "rb") as f:
            f.seek(start)
            remaining = end - start + 1
            while remaining > 0:
                chunk = f.read(min(1024 * 256, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk

    headers = {
        "Content-Range": f"bytes {start}-{end}/{file_size}",
        "Accept-Ranges": "bytes",
        "Content-Length": str(end - start + 1),
        "Content-Type": content_type,
    }
    return StreamingResponse(iter_chunk(), status_code=206, headers=headers)


@app.get("/media/{folder}/{filename}")
def media(folder: str, filename: str, request: Request):
    root = MEDIA_ROOTS.get(folder)
    if root is None:
        raise HTTPException(404, "unknown media folder")
    # path traversal guard: resolve and verify containment
    path = (root / filename).resolve()
    if root.resolve() not in path.parents and path.parent != root.resolve():
        raise HTTPException(403, "invalid path")
    if not path.is_file():
        raise HTTPException(404, "file not found")
    return _range_response(path, request.headers.get("range"))


# --------------------------------------------------------------------------- #
# Static hosting: in production (Render/Docker) FastAPI also serves the built
# React app, so frontend + backend share one origin -> no CORS, no proxy.
# --------------------------------------------------------------------------- #
DIST_DIR = config.BASE_DIR / "frontend" / "dist"


@app.get("/", include_in_schema=False)
def spa_root():
    index = DIST_DIR / "index.html"
    if index.is_file():
        return FileResponse(index)
    return JSONResponse({"detail": "frontend not built (run npm run build)"},
                        status_code=404)


@app.exception_handler(404)
async def spa_fallback(request, exc):
    """API/media -> JSON 404. Everything else GET -> the SPA (deep links + assets)."""
    path = request.url.path
    if request.method != "GET" or path.startswith(("/api", "/media")):
        return JSONResponse({"detail": "not found"}, status_code=404)
    if DIST_DIR.is_dir():
        root = DIST_DIR.resolve()
        if path not in ("/", ""):
            # exact file (favicon.svg, icons.svg, assets/*.js|css) -> serve as-is
            candidate = (DIST_DIR / path.lstrip("/")).resolve()
            if (candidate == root or root in candidate.parents) and candidate.is_file():
                return FileResponse(candidate)
        return FileResponse(DIST_DIR / "index.html")  # SPA route (React Router)
    return JSONResponse({"detail": "not found"}, status_code=404)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app.main:app", host="127.0.0.1", port=8000, reload=True)
