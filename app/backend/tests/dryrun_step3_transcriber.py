"""STEP 3 dry-run: audio extract -> whisper transcription -> RMS fallback."""
import sys, pathlib, time
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))
from app.config import FFMPEG_BIN, UPLOADS_DIR
from app.models import db
from app.ai import transcriber

db.init_db()
src = UPLOADS_DIR / "sample_synth.mp4"
vid = "dryrun3"

# 1) Audio extraction
wav = transcriber.extract_wav(vid, src)
assert wav and wav.exists() and wav.stat().st_size > 10000, "wav extract failed"
print(f"wav OK -> {wav.name} {wav.stat().st_size/1e6:.2f} MB")

# 2) RMS envelope (pure numpy, always works)
env = transcriber.rms_envelope(wav)
assert len(env) >= 29 and all(0 <= e["v"] <= 1 for e in env), env[:3]
print(f"RMS OK -> {len(env)} buckets, sample: {env[:3]}")

# 3) Whisper (sine tone = near-silent speech; should return None or [] without crashing)
t0 = time.time()
segs = transcriber.transcribe_whisper(wav)
print(f"whisper -> {type(segs).__name__}, {len(segs or [])} segments, {time.time()-t0:.1f}s")
wav.unlink(missing_ok=True)

# 4) Full analyze_audio with cache
res1 = transcriber.analyze_audio(vid, src, has_audio=True)
res2 = transcriber.analyze_audio(vid, src, has_audio=True)  # must hit cache
assert res1["mode"] in ("whisper", "rms") and res2 == res1
print(f"analyze OK -> mode={res1['mode']}, segments={len(res1['segments'])}, rms={len(res1['rms'])} (cached)")

# 5) No-audio video must not crash
noaudio = UPLOADS_DIR / "dryrun3_noaudio.mp4"
import subprocess
if not noaudio.exists():
    subprocess.run([FFMPEG_BIN, "-y", "-f", "lavfi", "-i", "testsrc2=duration=3:size=320x240:rate=10",
                    "-c:v", "libx264", "-preset", "ultrafast", "-an", str(noaudio)],
                   check=True, capture_output=True, timeout=60)
res3 = transcriber.analyze_audio("dryrun3_noaudio", noaudio, has_audio=False)
assert res3["segments"] == []
print("no-audio OK -> graceful empty transcript")

print("STEP3 TRANSCRIBER OK")
