"""Steps 1-2: secure save helpers, ffprobe metadata, cover thumbnail."""
import json
import subprocess
import uuid
from pathlib import Path

from ..config import FFMPEG_BIN, FFPROBE_BIN, THUMBS_DIR, UPLOADS_DIR
from ..models import db

ALLOWED_EXT = {".mp4", ".mov", ".mkv", ".webm", ".avi"}


class VideoValidationError(ValueError):
    pass


def probe(path: Path) -> dict:
    """Extract duration/resolution/fps/audio info via ffprobe. Raises on corrupt files."""
    if not FFPROBE_BIN:
        raise VideoValidationError("ffprobe not found on this system")
    cmd = [
        FFPROBE_BIN, "-v", "error", "-print_format", "json",
        "-show_format", "-show_streams", str(path),
    ]
    try:
        out = subprocess.run(cmd, capture_output=True, timeout=60, check=True)
    except subprocess.CalledProcessError as e:
        raise VideoValidationError(f"Corrupt or unreadable video: {e.stderr.decode(errors='ignore')[:200]}")
    data = json.loads(out.stdout or b"{}")

    vstreams = [s for s in data.get("streams", []) if s.get("codec_type") == "video"]
    if not vstreams:
        raise VideoValidationError("No video stream found in file")
    vs = vstreams[0]

    # FPS from r_frame_rate like "30000/1001"
    fps = 0.0
    num, _, den = (vs.get("r_frame_rate") or "0/1").partition("/")
    try:
        fps = round(int(num) / int(den or 1), 3)
    except (ValueError, ZeroDivisionError):
        fps = 0.0

    duration = float(data.get("format", {}).get("duration") or vs.get("duration") or 0)
    if duration <= 0:
        raise VideoValidationError("Video duration is zero (corrupt header)")

    return {
        "duration": round(duration, 3),
        "width": int(vs.get("width") or 0),
        "height": int(vs.get("height") or 0),
        "fps": fps,
        "has_audio": any(s.get("codec_type") == "audio" for s in data.get("streams", [])),
        "size_bytes": int(data.get("format", {}).get("size") or path.stat().st_size),
        "codec": vs.get("codec_name", ""),
    }


def make_thumbnail(video_id: str, src: Path, duration: float) -> str:
    """Cover thumbnail at t=1s (or 10% duration). Returns filename in thumbs/."""
    if not FFMPEG_BIN:
        return ""
    ts = min(1.0, duration * 0.1) if duration > 0 else 1.0
    out_name = f"{video_id}.jpg"
    out = THUMBS_DIR / out_name
    cmd = [
        FFMPEG_BIN, "-y", "-ss", f"{ts:.2f}", "-i", str(src),
        "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", str(out),
    ]
    try:
        subprocess.run(cmd, capture_output=True, timeout=60, check=True)
    except Exception:
        return ""
    return f"/media/thumbs/{out_name}" if out.exists() else ""


def safe_save(uploaded_name: str, stream) -> tuple[str, Path]:
    """Stream multipart upload straight to disk under a UUID name (no RAM buffering)."""
    ext = Path(uploaded_name).suffix.lower()
    if ext not in ALLOWED_EXT:
        raise VideoValidationError(f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXT))}")
    video_id = str(uuid.uuid4())
    dest = (UPLOADS_DIR / f"{video_id}{ext}").resolve()
    # Path traversal guard: must stay inside uploads/
    if UPLOADS_DIR.resolve() not in dest.parents:
        raise VideoValidationError("Invalid destination path")
    with open(dest, "wb") as f:
        while chunk := stream.read(1024 * 1024):  # 1 MB chunks
            f.write(chunk)
    return video_id, dest


def ingest(uploaded_name: str, stream) -> dict:
    """Full Step 1-2: save -> probe -> thumbnail -> SQLite row."""
    video_id, dest = safe_save(uploaded_name, stream)
    try:
        meta = probe(dest)
    except VideoValidationError:
        dest.unlink(missing_ok=True)
        raise
    thumb = make_thumbnail(video_id, dest, meta["duration"])
    row = {
        "id": video_id,
        "filename": dest.name,
        "orig_name": uploaded_name,
        "path": str(dest),
        "thumb": thumb,
        "status": "ready",
        **meta,
    }
    db.insert("videos", row)
    row["thumbnail_url"] = thumb
    return row
