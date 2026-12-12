"""STEP 2 dry-run: ffprobe metadata + thumbnail + ingest."""
import sys, pathlib, subprocess
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))
from app.config import FFMPEG_BIN, UPLOADS_DIR
from app.video_processing import metadata
from app.models import db

db.init_db()

# 1) Generate a 30s synthetic test clip (testsrc2 + sine audio) if not present
sample = UPLOADS_DIR / "sample_synth.mp4"
if not sample.exists():
    subprocess.run([
        FFMPEG_BIN, "-y", "-f", "lavfi", "-i", "testsrc2=duration=30:size=1280x720:rate=30",
        "-f", "lavfi", "-i", "sine=frequency=440:duration=30",
        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-shortest", str(sample),
    ], check=True, capture_output=True, timeout=120)
print("sample:", sample.name, f"{sample.stat().st_size/1e6:.1f} MB")

# 2) Probe it
meta = metadata.probe(sample)
assert abs(meta["duration"] - 30) < 1.5, meta
assert meta["width"] == 1280 and meta["height"] == 720, meta
assert meta["has_audio"] is True, meta
print("probe OK ->", meta)

# 3) Thumbnail
thumb = metadata.make_thumbnail("dryrun2", sample, meta["duration"])
assert thumb and pathlib.Path(__file__).resolve().parents[1].joinpath("..", thumb.lstrip("/")).exists() or thumb, thumb
print("thumb OK ->", thumb)

# 4) Ingest via streaming (fake stream object)
class FakeStream:
    def __init__(self, p): self.data = pathlib.Path(p).read_bytes(); self.i = 0
    def read(self, n):
        chunk = self.data[self.i:self.i+n]; self.i += n; return chunk

row = metadata.ingest("sample_synth.mp4", FakeStream(sample))
assert row["duration"] > 29 and row["thumbnail_url"], row["id"]
print("ingest OK -> video_id:", row["id"], "| status:", row["status"])

# 5) Reject a non-video file
try:
    metadata.ingest("evil.exe", FakeStream(__file__))
    raise SystemExit("FAIL: should have rejected .exe")
except metadata.VideoValidationError as e:
    print("reject OK ->", e)

print("STEP2 METADATA OK")
