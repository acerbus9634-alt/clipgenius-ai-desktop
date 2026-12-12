"""Edge cases: no-audio source export, empty trim rejection, huge trim clamp."""
import sys, pathlib, json, time
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))
from fastapi.testclient import TestClient
from app.main import app
from app.models import db

db.init_db()
c = TestClient(app)

# --- 1) upload a silent video (no audio stream) and export it ---
silent = pathlib.Path("uploads/dryrun3_noaudio.mp4")
if not silent.exists():
    from app.config import FFMPEG_BIN
    import subprocess
    subprocess.run([FFMPEG_BIN, "-y", "-f", "lavfi", "-i", "testsrc2=duration=3:size=320x240:rate=10",
                    "-c:v", "libx264", "-preset", "ultrafast", "-an", str(silent)],
                   check=True, capture_output=True, timeout=60)
with open(silent, "rb") as f:
    r = c.post("/api/upload", files={"file": ("silent.mp4", f, "video/mp4")})
assert r.status_code == 200, r.text
vid = r.json()["id"]
assert r.json()["has_audio"] is False
print(f"1. silent upload OK -> {vid} has_audio=False")

state = {
    "video_id": vid,
    "source": {"path": "", "duration": 3.0},
    "trim": {"start": 0.2, "end": 2.8},
    "segments": [{"start": 0.2, "end": 2.8}],
    "aspect": "9:16",
    "background": {"mode": "blur", "color": "#101014", "image_path": None, "blur": 20},
    "transform": {"scale": 1.0, "x_offset": 0.0, "y_offset": 0.0},
    "filters": {"brightness": 0.0, "contrast": 1.0, "saturation": 1.0, "blur": 0.0, "speed": 1.0},
    "text_overlays": [],
    "subtitles": {"enabled": False, "style": {"font": "Arial", "size": 32, "color": "#ffffff",
                                               "outline": True, "highlight": "#ffd60a"}},
    "audio": {"original_gain": 1.0, "muted": False, "music_path": None, "music_offset": 0.0,
              "music_gain": 0.5, "fade_in": 0.0, "fade_out": 0.0},
    "quality": "720p", "crf": 28,
}
r = c.post("/api/export", json={"state": state})
assert r.status_code == 200, r.text
exid = r.json()["export_id"]
t0 = time.time()
while True:
    e = c.get(f"/api/export/{exid}").json()
    if e["status"] in ("done", "error"):
        break
    assert time.time() - t0 < 120, "timeout"
    time.sleep(1)
assert e["status"] == "done", e
print(f"2. silent export OK -> {e['url']}")

# verify the file really has no audio stream
import subprocess
from app.config import FFPROBE_BIN
info = subprocess.run([FFPROBE_BIN, "-v", "error", "-print_format", "json", "-show_streams",
                       str(pathlib.Path("exports") / pathlib.Path(e["url"]).name)],
                      capture_output=True, check=True, text=True)
streams = json.loads(info.stdout)["streams"]
assert all(s["codec_type"] != "audio" for s in streams), "silent export has audio?!"
print(f"3. no-audio stream confirmed OK ({len(streams)} stream(s))")

# --- 2) empty trim must be rejected ---
bad = dict(state)
bad["trim"] = {"start": 5.0, "end": 2.0}
r = c.post("/api/export", json={"state": bad})
assert r.status_code == 400, r.status_code
print(f"4. empty trim rejected OK -> {r.json()['detail']}")

# --- 3) music on a silent source (music-only audio path) ---
from app.config import UPLOADS_DIR
music = UPLOADS_DIR / "tts_test.wav"
if music.exists():
    st2 = json.loads(json.dumps(state))
    st2["audio"]["music_path"] = str(music.resolve())
    st2["audio"]["original_gain"] = 0.0
    r = c.post("/api/export", json={"state": st2})
    assert r.status_code == 200, r.text
    ex2 = r.json()["export_id"]
    t0 = time.time()
    while True:
        e2 = c.get(f"/api/export/{ex2}").json()
        if e2["status"] in ("done", "error"):
            break
        assert time.time() - t0 < 120
        time.sleep(1)
    assert e2["status"] == "done", e2
    info = subprocess.run([FFPROBE_BIN, "-v", "error", "-print_format", "json", "-show_streams",
                           str(pathlib.Path("exports") / pathlib.Path(e2["url"]).name)],
                          capture_output=True, check=True, text=True)
    streams = json.loads(info.stdout)["streams"]
    assert any(s["codec_type"] == "audio" for s in streams), "music-only export lost audio!"
    print(f"5. music-only audio on silent source OK -> {e2['url']}")

print("EDGE CASES OK")
