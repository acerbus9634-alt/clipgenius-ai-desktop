"""E2E journey test against a LIVE server (start uvicorn on :8000 first).

Uploads a real speech video -> analyzes -> polls job -> plays clips -> exports.
    python backend/tests/e2e_live.py
"""
import pathlib
import sys
import time

import httpx

BASE = "http://127.0.0.1:8000"
ROOT = pathlib.Path(__file__).resolve().parents[2]
# 12.5s clip with real TTS speech + a scene cut (built by earlier steps)
SAMPLE = ROOT / "uploads" / "multiscene.mp4"
assert SAMPLE.exists(), f"missing fixture {SAMPLE} — run dryrun steps first"


def main() -> int:
    c = httpx.Client(base_url=BASE, timeout=60.0)

    # 0) health
    h = c.get("/api/health").json()
    assert h["ffmpeg"], h
    print(f"1. health OK -> ai_mode={h['ai_mode']} whisper={h['whisper']}")

    # 1) upload
    with open(SAMPLE, "rb") as f:
        r = c.post("/api/upload", files={"file": ("e2e_speech.mp4", f, "video/mp4")})
    assert r.status_code == 200, r.text
    vid = r.json()["id"]
    print(f"2. upload OK -> {vid}")

    # 2) analyze (30s target on a 12.5s video must degrade gracefully)
    r = c.post(f"/api/analyze/{vid}", json={"target_duration": 15})
    assert r.status_code == 200, r.text
    job = r.json()["job_id"]

    # 3) poll
    t0 = time.time()
    while True:
        j = c.get(f"/api/jobs/{job}").json()
        if j["status"] in ("done", "error"):
            break
        assert time.time() - t0 < 180, "analysis timed out"
        time.sleep(1.5)
    assert j["status"] == "done", j
    print(f"3. analysis OK -> {j['message']} in {time.time() - t0:.0f}s")

    # 4) clips playable
    cl = c.get(f"/api/clips/{vid}").json()
    clips = cl["clips"]
    assert clips, "no clips generated"
    print(f"4. clips OK -> {len(clips)} clip(s), mode={cl['analysis_mode']}")
    for cp in clips:
        resp = c.get(cp["video_url"], headers={"Range": "bytes=0-1023"})
        assert resp.status_code == 206, (cp["video_url"], resp.status_code)
        thumb = c.get(cp["thumbnail_url"])
        assert thumb.status_code == 200
        print(f"   - {cp['title']!r} {cp['start']}-{cp['end']}s "
              f"score={cp['score']:.2f} [{cp['source_label']}] range=OK thumb=OK")

    # 5) editor flow: suggestions -> apply -> chat -> save
    state = c.get(f"/api/video/{vid}").json()
    edit_state = {
        "video_id": vid,
        "source": {"path": "", "duration": state["duration"]},
        "trim": {"start": clips[0]["start"], "end": clips[0]["end"]},
        "segments": [{"start": clips[0]["start"], "end": clips[0]["end"]}],
        "aspect": "16:9",
        "background": {"mode": "none", "color": "#101014", "image_path": None, "blur": 24},
        "transform": {"scale": 1.0, "x_offset": 0.0, "y_offset": 0.0},
        "filters": {"brightness": 0.0, "contrast": 1.0, "saturation": 1.0,
                    "blur": 0.0, "speed": 1.0},
        "text_overlays": [],
        "subtitles": {"enabled": False,
                      "style": {"font": "Arial", "size": 32, "color": "#ffffff",
                                "outline": True, "highlight": "#ffd60a"}},
        "audio": {"original_gain": 1.0, "muted": False, "music_path": None,
                  "music_offset": 0.0, "music_gain": 0.5, "fade_in": 0.0, "fade_out": 0.0},
        "quality": "720p", "crf": 26,
    }
    sugs = c.post("/api/ai-suggestions", json={"state": edit_state, "clip": clips[0]}).json()
    assert sugs["suggestions"], "no suggestions returned"
    first = next((s for s in sugs["suggestions"] if s["mutation"]), None)
    if first:
        applied = c.post("/api/apply-suggestion",
                         json={"state": edit_state, "mutation": first["mutation"]}).json()
        edit_state = applied["state"]
    print(f"5. suggestions OK -> {len(sugs['suggestions'])} cards, "
          f"applied {first['mutation']['op'] if first else 'none'}")

    chat = c.post("/api/ai-chat", json={"state": edit_state, "message": "convert to 9:16"}).json()
    edit_state = chat["state"]
    assert edit_state["aspect"] == "9:16"
    print(f"6. chat OK -> {chat['reply']}")

    assert c.post("/api/edit", json={"state": edit_state}).json()["ok"]
    print("7. edit save OK")

    # 6) export
    # need the real source path: the backend resolves it from video_id
    r = c.post("/api/export", json={"state": edit_state})
    assert r.status_code == 200, r.text
    exid = r.json()["export_id"]
    t0 = time.time()
    while True:
        e = c.get(f"/api/export/{exid}").json()
        if e["status"] in ("done", "error"):
            break
        assert time.time() - t0 < 300, "export timed out"
        time.sleep(1.5)
    assert e["status"] == "done", e
    print(f"8. export OK -> {e['url']} ({e['progress']}%)")

    # 7) download with range
    d = c.get(e["url"], headers={"Range": "bytes=0-4095"})
    assert d.status_code == 206 and len(d.content) == 4096
    print(f"9. download OK -> {d.headers.get('content-range')}")

    stats = c.get("/api/stats").json()
    print(f"\nE2E LIVE PASSED — stats: {stats}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
