"""STEP 6 dry-run: snap windows + cut real MP4 clips + regenerate pruning."""
import sys, pathlib, time, subprocess
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))
from app.config import UPLOADS_DIR, CLIPS_DIR, FFPROBE_BIN
from app.models import db
from app.video_processing import clipper
import json

db.init_db()

# Use the multiscene video (12.53s, cut at 8.53s) registered in DB
src = UPLOADS_DIR / "multiscene.mp4"
vid_id = "dryrun6"
db.insert("videos", {"id": vid_id, "filename": "multiscene.mp4", "path": str(src),
                     "duration": 12.53, "width": 1280, "height": 720, "has_audio": 1})

# fake transcript + cuts (real ones cached from earlier steps)
segs = [{"start": 0.0, "end": 4.72, "text": "Welcome to Clip Genius. This is a test of the speech to text pipeline."},
        {"start": 5.52, "end": 8.4, "text": "How do we build amazing short videos?"}]
cuts = [8.52]

# 1) snapping: start near a cut should snap to it within ±1.5s
s, e = clipper.snap_window(9.1, 12.4, segs, cuts, 12.53)
print(f"snap OK -> 9.1-12.4 becomes {s}-{e} (cut anchor 8.52 within 1.5s)")
assert abs(s - 8.52) <= 1.6, (s, e)
# never snap a window into uselessness
s2, e2 = clipper.snap_window(0.2, 3.4, segs, cuts, 12.53)
assert e2 - s2 >= 3.0

# 2) cut two real clips
cands = [
    {"start": 0.5, "end": 8.0, "title": "Intro hook", "description": "d",
     "highlight_reason": "question hook", "suggested_platform": "TikTok",
     "engagement_score": 0.9},
    {"start": 8.6, "end": 12.3, "title": "Scene two", "description": "d",
     "highlight_reason": "scene boundary", "suggested_platform": "Reels",
     "engagement_score": 0.7},
]
t0 = time.time()
rows = clipper.select_and_cut(vid_id, cands, target_duration=8,
                              segments=segs, cuts=cuts,
                              analysis_mode="fallback", source_label="Heuristic Fallback")
elapsed = time.time() - t0
print(f"cut OK -> {len(rows)} clips in {elapsed:.1f}s")
assert len(rows) == 2, rows

for r in rows:
    p = pathlib.Path(r["path"])
    assert p.exists() and p.stat().st_size > 5000, r
    # probe duration of clip
    out = subprocess.run([FFPROBE_BIN, "-v", "error", "-print_format", "json",
                          "-show_format", str(p)], capture_output=True, check=True, text=True)
    dur = float(json.loads(out.stdout)["format"]["duration"])
    expect = r["end"] - r["start"]
    print(f"   {r['title']!r}: {r['start']}-{r['end']} file_dur={dur:.2f}s (expect ~{expect:.2f}) "
          f"| {r['thumbnail_url']}")
    assert abs(dur - expect) < 0.6, (dur, expect)
    assert r["video_url"].startswith("/media/clips/")
    assert pathlib.Path(CLIPS_DIR / f"{r['id']}.jpg").exists(), "thumbnail missing"

# 3) DB roundtrip with source label
got = clipper.get_clips(vid_id)
assert len(got) == 2 and got[0]["source_label"] == "Heuristic Fallback"

# 4) prune before regeneration
clipper.prune_clips(vid_id)
assert clipper.get_clips(vid_id) == []
assert not (CLIPS_DIR / f"{rows[0]['id']}.mp4").exists(), "stale clip file left behind"
print("prune OK -> files + rows removed")

print("STEP6 CLIPPER OK")
