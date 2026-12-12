"""STEP 12 dry-run (ClipGenius Desktop Pro): beats + word transcript + new export formats.

Covers the modules added for the desktop app:
  1) beat detection (click-track fixture -> ~120 BPM, steady tone -> no beats)
  2) word-level transcript pipeline (mocked Whisper, real caching + endpoint)
  3) GIF / WAV / MP3 export formats + MP4 regression + muted error path
  4) keyframe state round-trip through the Pydantic contract
  5) REST endpoints /api/beats, /api/transcript, /api/export?format=gif

Run:  python tests/dryrun_step12_extended.py
"""
import pathlib
import sys
import time
import wave

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))
from app.ai import beats as beat_detect                     # noqa: E402
from app.ai import transcriber                              # noqa: E402
from app.config import EXPORTS_DIR, FFMPEG_BIN, UPLOADS_DIR  # noqa: E402
from app.edit_state import EditProjectState                 # noqa: E402
from app.models import db                                   # noqa: E402
from app.video_processing import renderer                   # noqa: E402

db.init_db()
assert FFMPEG_BIN, "ffmpeg required"

# --------------------------------------------------------------------------- #
# fixtures
# --------------------------------------------------------------------------- #
# 1) click track: 0.9-amplitude transient every 0.5 s over a quiet floor, 12 s
click = UPLOADS_DIR / "beat_click.wav"
if not click.exists():
    rate, dur = 16000, 12.0
    t = np.arange(int(rate * dur)) / rate
    sig = 0.01 * np.random.RandomState(7).randn(t.size)
    for bt in np.arange(0.1, dur, 0.5):
        m = (t >= bt) & (t < bt + 0.03)
        sig[m] += 0.9 * np.exp(-(t[m] - bt) * 120)
    pcm = (np.clip(sig, -1, 1) * 32767).astype(np.int16)
    with wave.open(str(click), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm.tobytes())
print(f"fixture: {click.name} {click.stat().st_size / 1e3:.0f} KB")

# 2) sample video row (created by step2; probe+insert if this is a fresh DB)
sample = UPLOADS_DIR / "sample_synth.mp4"
assert sample.exists(), "sample_synth.mp4 missing - run dryrun_step2 first"
row = next(iter(db.query("SELECT * FROM videos WHERE path LIKE '%sample_synth%'")), None)
if not row:
    from app.video_processing import metadata
    meta = metadata.probe(sample)
    db.insert("videos", {
        "id": "t12_sample", "filename": "sample_synth.mp4",
        "orig_name": "sample_synth.mp4", "path": str(sample),
        "duration": meta["duration"], "width": meta["width"],
        "height": meta["height"], "fps": meta.get("fps") or 30,
        "has_audio": 1 if meta["has_audio"] else 0,
        "size_bytes": meta["size_bytes"], "status": "ready",
    })
    row = db.get("videos", "id", "t12_sample")
vid = row["id"]
src = pathlib.Path(row["path"])
print(f"sample row: {vid} -> {src.name}")

# --------------------------------------------------------------------------- #
# 1) beats: click track -> ~24 onsets @ 0.5 s spacing, BPM ~120
# --------------------------------------------------------------------------- #
res = beat_detect.get_beats("t12_beatfixture", click, True)
bt, bpm = res["beats"], res["bpm"]
print(f"beats -> {len(bt)} onsets, bpm={bpm}")
assert 20 <= len(bt) <= 27, f"expected ~24 clicks, got {len(bt)}"
gaps = np.diff(bt)
assert 0.4 <= float(np.median(gaps)) <= 0.6, f"median gap {np.median(gaps)}"
assert 100 <= bpm <= 140, f"bpm {bpm}"
# cached: second call must be identical without re-decoding
res2 = beat_detect.get_beats("t12_beatfixture", click, True)
assert res2 == res, "beats cache mismatch"

# steady sine tone -> no beats (absolute floor kills noise peaks)
res_tone = beat_detect.get_beats(vid, src, True)
print(f"steady tone -> {len(res_tone['beats'])} beats (expect 0)")
assert res_tone["beats"] == [], res_tone

# --------------------------------------------------------------------------- #
# 2) word transcript pipeline (mocked Whisper model, real wav extract + cache)
# --------------------------------------------------------------------------- #
class _FakeWord:
    def __init__(self, word, start, end):
        self.word, self.start, self.end = word, start, end


class _FakeSeg:
    def __init__(self, words):
        self.words = [_FakeWord(*w) for w in words]


class _FakeModel:
    def transcribe(self, path, **kw):
        assert kw.get("word_timestamps") is True, "word_timestamps not requested"
        return [_FakeSeg([("Hello", 0.1, 0.4), ("world", 0.4, 0.9)]),
                _FakeSeg([("test", 1.0, 1.4)])], None


transcriber._model = _FakeModel()
transcriber._model_tried = True

words = transcriber.get_words(vid, src, True)
print(f"words -> {len(words)}: {[w['word'] for w in words]}")
assert len(words) == 3 and words[0] == {"word": "Hello", "start": 0.1, "end": 0.4}
# cached: model removed -> still served from SQLite
transcriber._model = None
words2 = transcriber.get_words(vid, src, True)
assert words2 == words, "words cache mismatch"

# --------------------------------------------------------------------------- #
# 3) keyframe state round-trip through the Pydantic contract
# --------------------------------------------------------------------------- #
base = dict(video_id=vid, trim={"start": 0.0, "end": 3.0}, aspect="16:9",
            quality="720p")
st = EditProjectState(
    **base,
    keyframes={"transform.scale": [{"t": 0.0, "v": 1.0, "ease": "linear"},
                                   {"t": 2.0, "v": 1.5, "ease": "easeInOut"}]},
).model_dump()
assert st["keyframes"]["transform.scale"][1]["v"] == 1.5
assert st["transform"]["rotation"] == 0.0 and st["transform"]["opacity"] == 1.0
print("keyframe state round-trip OK")

# --------------------------------------------------------------------------- #
# 4) export formats (direct renderer): gif / wav / mp3 / mp4 + error path
# --------------------------------------------------------------------------- #
gif = renderer.run_export(st, "t12_test_gif", fmt="gif", gif_fps=8, gif_width=320)
head = gif.read_bytes()[:6]
print(f"gif -> {gif.name} {gif.stat().st_size / 1e3:.0f} KB {head[:3]!r}")
assert head[:3] == b"GIF", head

wav_out = renderer.run_export(st, "t12_test_wav", fmt="wav")
wh = wav_out.read_bytes()[:4]
print(f"wav -> {wav_out.name} {wav_out.stat().st_size / 1e3:.0f} KB {wh!r}")
assert wh == b"RIFF" and wav_out.stat().st_size > 200_000

mp3_out = renderer.run_export(st, "t12_test_mp3", fmt="mp3")
mh = mp3_out.read_bytes()[:3]
is_mp3 = mh == b"ID3" or (mp3_out.read_bytes()[0] == 0xFF and
                          (mp3_out.read_bytes()[1] & 0xE0) == 0xE0)
print(f"mp3 -> {mp3_out.name} {mp3_out.stat().st_size / 1e3:.0f} KB {mh!r}")
assert is_mp3

mp4_out = renderer.run_export(st, "t12_test_mp4")          # default regression
assert b"ftyp" in mp4_out.read_bytes()[:16]
print(f"mp4 -> {mp4_out.name} {mp4_out.stat().st_size / 1e3:.0f} KB (regression OK)")

# muted + no music -> audio-only export must fail cleanly
st_muted = EditProjectState(**base, audio={"muted": True}).model_dump()
try:
    renderer.run_export(st_muted, "t12_test_muted", fmt="wav")
    raise SystemExit("FAIL: muted wav export should have raised")
except renderer.RenderError as e:
    print(f"muted audio rejected OK -> {e}")

# --------------------------------------------------------------------------- #
# 5) REST endpoints
# --------------------------------------------------------------------------- #
from fastapi.testclient import TestClient   # noqa: E402
from app.main import app                     # noqa: E402

client = TestClient(app)

r = client.get(f"/api/beats/{vid}")
assert r.status_code == 200 and r.json()["beats"] == [], r.text
print("GET /api/beats (sine) -> 200, no beats OK")

r = client.get("/api/transcript/does-not-exist")
assert r.status_code == 404, r.status_code
r = client.get(f"/api/transcript/{vid}", params={"words": 1})
assert r.status_code == 200 and len(r.json()["words"]) == 3, r.text
print("GET /api/transcript?words=1 -> 200, 3 words OK")

# full API export path with format=gif
r = client.post("/api/export", json={"state": st, "format": "gif",
                                     "gif_fps": 8, "gif_width": 320})
assert r.status_code == 200, r.text
eid = r.json()["export_id"]
job = {}
deadline = time.time() + 90
while time.time() < deadline:
    job = client.get(f"/api/export/{eid}").json()
    if job["status"] in ("done", "error"):
        break
    time.sleep(0.5)
assert job["status"] == "done", job
assert job["url"].endswith(".gif"), job["url"]
dl = client.get(job["url"], headers={"Range": "bytes=0-99"})
assert dl.status_code == 206 and dl.content[:3] == b"GIF"
print(f"POST /api/export format=gif -> done, Range download 206 OK ({job['url']})")

r = client.post("/api/export", json={"state": st, "format": "bmp"})
assert r.status_code == 400, r.status_code
print("invalid format rejected OK")

# --------------------------------------------------------------------------- #
# cleanup (keep fixtures for fast re-runs)
# --------------------------------------------------------------------------- #
for name in ("t12_test_gif.gif", "t12_test_wav.wav", "t12_test_mp3.mp3",
             "t12_test_mp4.mp4"):
    (EXPORTS_DIR / name).unlink(missing_ok=True)
(EXPORTS_DIR / pathlib.Path(job["url"]).name).unlink(missing_ok=True)

print("\nSTEP12 EXTENDED OK - beats, word transcript, gif/wav/mp3 exports, keyframes")
