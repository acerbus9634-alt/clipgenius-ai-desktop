"""Steps 7-8: non-overlapping candidate selection + FFmpeg subclip cutting.

- Snaps cut start/end to nearest transcript pause or scene boundary (±1.5s)
- Fast accurate seek (-ss before -i) with re-encode to H.264/AAC so clips
  start cleanly on keyframe 0 and play everywhere.
"""
import subprocess
import uuid
from pathlib import Path

from ..config import CLIPS_DIR, FFMPEG_BIN
from ..models import db


class ClipError(RuntimeError):
    pass


# ---------- snapping ---------------------------------------------------------
def _pause_points(segments: list[dict], duration: float) -> list[float]:
    """Midpoints between transcript segments (natural breathing points)."""
    pts = [0.0, duration]
    for i in range(len(segments) - 1):
        gap_start = segments[i]["end"]
        gap_end = segments[i + 1]["start"]
        if gap_end - gap_start < 0.05:  # contiguous speech -> midpoint is a pause-ish point
            pts.append((gap_start + gap_end) / 2)
        else:
            pts.append((gap_start + gap_end) / 2)
    return sorted(p for p in pts if 0 <= p <= duration)


def snap(value: float, anchors: list[float], max_delta: float = 1.5) -> float:
    """Move value to nearest anchor within ±max_delta, else keep original."""
    if not anchors:
        return value
    nearest = min(anchors, key=lambda a: abs(a - value))
    if abs(nearest - value) <= max_delta:
        return round(nearest, 2)
    return round(value, 2)


def snap_window(start: float, end: float, segments: list[dict],
                cuts: list[float], duration: float) -> tuple[float, float]:
    anchors = sorted(set(_pause_points(segments, duration) + list(cuts)))
    s = snap(start, anchors)
    e = snap(end, anchors)
    if e - s < 3:  # never snap a window into uselessness
        return round(start, 2), round(end, 2)
    return s, e


# ---------- cutting ----------------------------------------------------------
def cut_clip(video_id: str, src: Path, start: float, end: float,
             clip_id: str | None = None) -> dict:
    """Cut a playable MP4 subclip + thumbnail. Returns clip row fields."""
    if not FFMPEG_BIN:
        raise ClipError("ffmpeg not found")
    clip_id = clip_id or str(uuid.uuid4())
    out = CLIPS_DIR / f"{clip_id}.mp4"
    duration = max(0.1, end - start)

    # -ss BEFORE -i = fast accurate seek; re-encode so first frame is exact
    cmd = [
        FFMPEG_BIN, "-y",
        "-ss", f"{start:.3f}",
        "-i", str(src),
        "-t", f"{duration:.3f}",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart",
        str(out),
    ]
    r = subprocess.run(cmd, capture_output=True, timeout=600)
    if r.returncode != 0 or not out.exists() or out.stat().st_size < 1024:
        out.unlink(missing_ok=True)
        raise ClipError(f"ffmpeg cut failed: {r.stderr.decode(errors='ignore')[-300:]}")

    thumb = _thumb(clip_id, out, duration)
    return {
        "id": clip_id,
        "path": str(out),
        "thumb": thumb,
        "video_url": f"/media/clips/{clip_id}.mp4",
        "thumbnail_url": thumb,
    }


def _thumb(clip_id: str, clip_path: Path, duration: float) -> str:
    if not FFMPEG_BIN:
        return ""
    out = CLIPS_DIR / f"{clip_id}.jpg"
    ts = min(1.0, duration * 0.1)
    cmd = [FFMPEG_BIN, "-y", "-ss", f"{ts:.2f}", "-i", str(clip_path),
           "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", str(out)]
    try:
        subprocess.run(cmd, capture_output=True, timeout=60, check=True)
    except Exception:  # noqa: BLE001
        return ""
    return f"/media/clips/{clip_id}.jpg" if out.exists() else ""


def select_and_cut(video_id: str, candidates: list[dict], target_duration: int,
                   segments: list[dict], cuts: list[float],
                   analysis_mode: str, source_label: str) -> list[dict]:
    """Snap windows, cut real MP4s, persist clip rows. Returns clip dicts."""
    vid = db.get("videos", "id", video_id)
    if not vid:
        raise ClipError("video not found")
    src = Path(vid["path"])
    duration = float(vid["duration"])

    results = []
    for cand in candidates:
        start = max(0.0, min(float(cand["start"]), duration))
        end = min(duration, max(start + 3.0, float(cand["end"])))
        start, end = snap_window(start, end, segments, cuts, duration)
        try:
            files = cut_clip(video_id, src, start, end)
        except ClipError as e:
            print(f"[clipper] skip window {start}-{end}: {e}")
            continue
        row = {
            "id": files["id"],
            "video_id": video_id,
            "title": cand.get("title", "Highlight"),
            "highlight_reason": cand.get("highlight_reason", ""),
            "suggested_platform": cand.get("suggested_platform", "TikTok"),
            "start": round(start, 2),
            "end": round(end, 2),
            "duration": round(end - start, 2),
            "score": float(cand.get("engagement_score", cand.get("score", 0.5))),
            "analysis_mode": analysis_mode,
            "thumb": files["thumb"],
            "path": files["path"],
            "target_duration": target_duration,
        }
        db.insert("clips", row)
        row["video_url"] = files["video_url"]
        row["thumbnail_url"] = files["thumbnail_url"]
        row["source_label"] = source_label
        results.append(row)
    return results


def get_clips(video_id: str) -> list[dict]:
    rows = db.query("SELECT * FROM clips WHERE video_id=? ORDER BY score DESC", (video_id,))
    for r in rows:
        r["video_url"] = f"/media/clips/{r['id']}.mp4"
        r["thumbnail_url"] = r["thumb"] or f"/media/clips/{r['id']}.jpg"
        r["source_label"] = ("Gemini Transcript Analysis"
                             if r.get("analysis_mode") == "gemini" else "Heuristic Fallback")
    return rows


def prune_clips(video_id: str) -> None:
    """Remove previous clip files before regeneration."""
    for r in db.query("SELECT id FROM clips WHERE video_id=?", (video_id,)):
        (CLIPS_DIR / f"{r['id']}.mp4").unlink(missing_ok=True)
        (CLIPS_DIR / f"{r['id']}.jpg").unlink(missing_ok=True)
    conn = db._conn()
    conn.execute("DELETE FROM clips WHERE video_id=?", (video_id,))
    conn.commit()
