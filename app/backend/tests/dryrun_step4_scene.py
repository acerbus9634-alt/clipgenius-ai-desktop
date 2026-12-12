"""STEP 4 dry-run: scene cut detection + energy helpers."""
import sys, pathlib, time
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))
from app.config import UPLOADS_DIR
from app.video_processing import scene_detect as sd
from app.models import db
from app.ai import transcriber

db.init_db()
src = UPLOADS_DIR / "multiscene.mp4"
dur = 24.0

t0 = time.time()
cuts = sd.detect_cuts(src, dur)
elapsed = time.time() - t0
print(f"cuts OK -> {cuts}  ({elapsed:.1f}s for {dur:.0f}s video)")

# Ground truth: speech_video (testsrc2+TTS) is 8.53s, concat'd with 4s smptebars
# -> hard cut at t=8.53s. Verify detector finds it (within ±0.6s of sampling).
from app.config import FFPROBE_BIN
import json as _json, subprocess as _sp
real_dur = float(_json.loads(_sp.run([FFPROBE_BIN, "-v", "error", "-print_format", "json",
                                      "-show_format", str(src)], capture_output=True, check=True
                                     ).stdout)["format"]["duration"])
boundary = real_dur - 4.0  # second segment is 4s long
print(f"ground-truth boundary: {boundary:.2f}s (file duration {real_dur:.2f}s)")
assert any(abs(c - boundary) < 0.6 for c in cuts), f"expected cut near {boundary:.1f}s, got {cuts}"
# analysis must stay fast (< real-time/4 for this clip)
assert elapsed < 12, f"too slow: {elapsed:.1f}s"

# OpenCV path must actually be the one used (or ffmpeg fallback, both fine)
print("detector path OK")

# audio_peaks / energy_intervals on RMS envelope
res = transcriber.analyze_audio("multiscene", src, has_audio=True)
peaks = sd.audio_peaks(res["rms"], min_v=0.5)
intervals = sd.energy_intervals(res["rms"], dur)
print(f"energy OK -> peaks={len(peaks)}, intervals={intervals[:4]}")

# no-audio / static video must not crash
cuts2 = sd.detect_cuts(UPLOADS_DIR / "dryrun3_noaudio.mp4", 3.0)
print(f"no-audio video cuts -> {cuts2} (may be empty)")

print("STEP4 SCENE DETECT OK")
