"""Multi-clip verification: 70s speech video must yield 3 ranked clips at 15s."""
import pathlib, sys, time
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))
from fastapi.testclient import TestClient
from app.main import app
from app.models import db

db.init_db()
c = TestClient(app)

sample = pathlib.Path("uploads/long_speech.mp4")
assert sample.exists(), "run the fixture builder first"

with open(sample, "rb") as f:
    r = c.post("/api/upload", files={"file": ("long_speech.mp4", f, "video/mp4")})
assert r.status_code == 200, r.text
vid = r.json()["id"]
print(f"upload OK -> {vid} duration={r.json()['duration']:.1f}s")

r = c.post(f"/api/analyze/{vid}", json={"target_duration": 15})
job = r.json()["job_id"]
t0 = time.time()
while True:
    j = c.get(f"/api/jobs/{job}").json()
    if j["status"] in ("done", "error"):
        break
    assert time.time() - t0 < 300, "timeout"
    time.sleep(1.5)
assert j["status"] == "done", j
print(f"analysis OK -> {j['message']} in {time.time()-t0:.0f}s | mode stage: {j['stage']}")

cl = c.get(f"/api/clips/{vid}").json()
clips = cl["clips"]
print(f"\nclips: {len(clips)} (target {cl['target_duration']}s, mode={cl['analysis_mode']})")
for cp in clips:
    print(f"  {cp['start']:6.1f}-{cp['end']:6.1f}s score={cp['score']:.3f} "
          f"| {cp['title'][:44]!r} | {cp['highlight_reason'][:40]} | {cp['suggested_platform']}")

# --- blueprint requirement: at least 3 ranked clips when source allows ---
assert len(clips) >= 3, f"expected >=3 clips for a 70s source, got {len(clips)}"

# ranked by score desc
scores = [cp["score"] for cp in clips]
assert scores == sorted(scores, reverse=True), "clips not ranked by score"

# non-overlapping
for i in range(len(clips)):
    for j_ in range(i + 1, len(clips)):
        a, b = clips[i], clips[j_]
        assert not (a["end"] > b["start"] and a["start"] < b["end"]), \
            f"overlap {a['start']}-{a['end']} vs {b['start']}-{b['end']}"

# durations near target (snap may adjust ±1.5s)
for cp in clips:
    assert 10 <= cp["duration"] <= 16.5, cp

# every clip playable (range request) + thumb exists
for cp in clips:
    rr = c.get(cp["video_url"], headers={"Range": "bytes=0-511"})
    assert rr.status_code == 206, cp["video_url"]
    tt = c.get(cp["thumbnail_url"])
    assert tt.status_code == 200 and len(tt.content) > 1000

print("\nMULTI-CLIP REQUIREMENT OK — 3+ ranked, non-overlapping, playable clips")
