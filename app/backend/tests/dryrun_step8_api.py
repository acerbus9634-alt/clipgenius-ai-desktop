"""STEP 8 dry-run: boot FastAPI, exercise every endpoint from API_CONTRACT.md."""
import sys, pathlib, time, json
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))
from fastapi.testclient import TestClient
from app.main import app
from app.models import db

db.init_db()
c = TestClient(app)

# --- health ---
r = c.get("/api/health")
assert r.status_code == 200, r.text
h = r.json()
assert h["ffmpeg"] and h["ai_mode"] in ("gemini", "fallback"), h
print("health OK ->", h)

# --- stats ---
r = c.get("/api/stats"); assert r.status_code == 200
print("stats OK ->", r.json())

# --- upload (real file via multipart) ---
sample = pathlib.Path("uploads/multiscene.mp4")
with open(sample, "rb") as f:
    r = c.post("/api/upload", files={"file": ("multiscene.mp4", f, "video/mp4")})
assert r.status_code == 200, r.text
up = r.json()
vid = up["id"]
print(f"upload OK -> id={vid} dur={up['duration']} thumb={up['thumbnail_url']}")
assert up["duration"] > 10

# --- reject bad upload ---
r = c.post("/api/upload", files={"file": ("evil.exe", b"MZbinary", "application/octet-stream")})
assert r.status_code == 400, r.status_code
print("reject OK ->", r.json()["detail"])

# --- get video ---
r = c.get(f"/api/video/{vid}"); assert r.status_code == 200 and r.json()["id"] == vid
r = c.get("/api/video/nope"); assert r.status_code == 404
print("get video OK")

# --- analyze (background job) ---
r = c.post(f"/api/analyze/{vid}", json={"target_duration": 8})
# 8 is invalid -> must 400
assert r.status_code == 400, r.status_code
print("validate target OK ->", r.json()["detail"])

r = c.post(f"/api/analyze/{vid}", json={"target_duration": 15})
assert r.status_code == 200
job = r.json()["job_id"]
print("analyze dispatched ->", job)

# poll until done (max 120s)
t0, status = time.time(), ""
while time.time() - t0 < 120:
    r = c.get(f"/api/jobs/{job}")
    j = r.json()
    status = j["status"]
    if status in ("done", "error"):
        break
    time.sleep(1.0)
print(f"job -> {status} after {time.time()-t0:.0f}s | stage={j['stage']} msg={j['message'][:80]}")
assert status == "done", j

# --- clips ---
r = c.get(f"/api/clips/{vid}")
assert r.status_code == 200
cl = r.json()
print(f"clips OK -> {len(cl['clips'])} clips, mode={cl['analysis_mode']}")
assert len(cl["clips"]) >= 1
clip0 = cl["clips"][0]
assert clip0["video_url"].startswith("/media/clips/")

# --- media serving with Range (206) ---
r = c.get(clip0["video_url"], headers={"Range": "bytes=0-1023"})
assert r.status_code == 206, r.status_code
assert "Content-Range" in r.headers
assert len(r.content) == 1024
print("range OK ->", r.headers["Content-Range"])
r = c.get(clip0["video_url"])
assert r.status_code == 200
# path traversal must be blocked
r = c.get("/media/clips/..%2F..%2Fbackend%2Fclipgenius.db")
assert r.status_code in (403, 404), r.status_code
print("traversal blocked ->", r.status_code)

# --- edit save ---
state = {
    "video_id": vid,
    "source": {"path": "", "duration": up["duration"]},
    "trim": {"start": 0.5, "end": 8.0},
    "segments": [{"start": 0.5, "end": 8.0}],
    "aspect": "9:16",
    "background": {"mode": "none", "color": "#101014", "image_path": None, "blur": 24},
    "transform": {"scale": 1.0, "x_offset": 0.0, "y_offset": 0.0},
    "filters": {"brightness": 0.0, "contrast": 1.0, "saturation": 1.0, "blur": 0.0, "speed": 1.0},
    "text_overlays": [{"id": "t1", "text": "HOOK", "x": 0.5, "y": 0.1, "size": 48,
                       "color": "#ffffff", "bold": True, "start": 0.0, "end": 3.0}],
    "subtitles": {"enabled": False, "style": {"font": "Arial", "size": 32, "color": "#ffffff",
                                               "outline": True, "highlight": "#ffd60a"}},
    "audio": {"original_gain": 1.0, "muted": False, "music_path": None, "music_offset": 0.0,
              "music_gain": 0.5, "fade_in": 0.0, "fade_out": 0.0},
    "quality": "720p", "crf": 28,
}
# fill real source path server-side via DB (editor receives it from /api/video)
db.insert("edits", {"video_id": "_draft", "state": json.dumps(state)})
r = c.post("/api/edit", json={"state": state})
assert r.status_code == 200 and r.json()["ok"]
print("edit save OK")

# --- ai suggestions ---
r = c.post("/api/ai-suggestions", json={"state": state, "clip": clip0})
assert r.status_code == 200
sugs = r.json()["suggestions"]
print(f"suggestions OK -> {len(sugs)} cards")
assert sugs, "expected at least one suggestion (9:16 + no subs + flat color)"
assert all(s["mutation"] is None or s["mutation"]["op"] in
           {"set_aspect","set_background","set_brightness","set_contrast","set_saturation",
            "set_bold_subtitles","set_subtitles_enabled","set_quality","enable_blur_bg"}
           for s in sugs), "mutation not whitelisted"

# --- apply suggestion (valid) ---
r = c.post("/api/apply-suggestion", json={"state": state, "mutation": sugs[0]["mutation"]})
assert r.status_code == 200, r.text
new_state = r.json()["state"]
print("apply OK ->", sugs[0]["mutation"]["op"], "| aspect now", new_state["aspect"])

# --- apply suggestion (malicious op must be rejected) ---
r = c.post("/api/apply-suggestion", json={"state": state, "mutation": {"op": "__import__"}})
assert r.status_code == 400, r.status_code
print("malicious op rejected ->", r.json()["detail"])

# --- ai chat (offline rule parser) ---
r = c.post("/api/ai-chat", json={"state": state, "message": "make background blurred"})
assert r.status_code == 200
cj = r.json()
assert cj["state"]["background"]["mode"] == "blur", cj
print("chat OK ->", cj["reply"])
r = c.post("/api/ai-chat", json={"state": state, "message": "convert to 9:16"})
assert r.json()["state"]["aspect"] == "9:16"
r = c.post("/api/ai-chat", json={"state": state, "message": "quantum tunneling"})
assert "offline" in r.json()["reply"].lower() or "try" in r.json()["reply"].lower()
print("chat fallback OK ->", r.json()["reply"][:60])

# --- export (real render) ---
# point state at the real source
state["source"]["path"] = str(sample.resolve())
r = c.post("/api/export", json={"state": state})
assert r.status_code == 200, r.text
exid = r.json()["export_id"]
t0 = None
while True:
    r = c.get(f"/api/export/{exid}")
    e = r.json()
    if e["status"] in ("done", "error"):
        break
    if t0 is None: t0 = time.time()
    assert time.time() - t0 < 300, "export timed out"
    time.sleep(1.0)
print(f"export -> {e['status']} progress={e['progress']} url={e['url']} msg={e['message'][:80]}")
assert e["status"] == "done" and e["url"], e

# --- download the export with Range ---
r = c.get(e["url"], headers={"Range": "bytes=0-99"})
assert r.status_code == 206 and len(r.content) == 100
print("export download OK ->", r.headers["Content-Range"])

# --- stats after ---
r = c.get("/api/stats"); print("final stats ->", r.json())

print("STEP8 API OK — all endpoints verified")
