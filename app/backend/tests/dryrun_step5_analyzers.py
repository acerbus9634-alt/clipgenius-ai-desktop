"""STEP 5 dry-run: heuristic analyzer + gemini clamp validation."""
import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))
from app.models import db
from app.ai import heuristic_analyzer as H
from app.ai import gemini_analyzer as G

db.init_db()

# Real transcript from the TTS speech video
segs = [
    {"start": 0.0, "end": 4.72, "text": "Welcome to Clip Genius. This is a test of the speech to text pipeline."},
    {"start": 5.52, "end": 15.92, "text": "How do we build amazing short videos?"},
]
# fabricate rms + cuts for a 20s video
rms = [{"t": float(t), "v": 0.6 if 4 <= t <= 16 else 0.2} for t in range(20)]
cuts = [8.52]

# --- heuristic scoring ---
clips = H.score_windows(duration=20.0, segments=segs, rms=rms, cuts=cuts,
                         target_duration=15, top_k=3)
print(f"heuristic -> {len(clips)} clips")
for c in clips:
    print(f"   {c['start']:6.1f}-{c['end']:6.1f} score={c['engagement_score']:.3f} "
          f"| {c['title'][:40]!r} | {c['highlight_reason']} | {c['suggested_platform']}")
assert 1 <= len(clips) <= 3
# schema completeness (identical contract as Gemini)
required = {"start", "end", "title", "description", "highlight_reason",
            "suggested_platform", "engagement_score"}
for c in clips:
    assert required <= set(c), f"missing keys: {required - set(c)}"
    assert 0 <= c["start"] < c["end"] <= 20.01, c
# non-overlapping
for i in range(len(clips)):
    for j in range(i + 1, len(clips)):
        a, b = clips[i], clips[j]
        overlap = a["end"] > b["start"] and a["start"] < b["end"]
        assert not overlap, f"overlap: {a} vs {b}"
print("non-overlap + schema OK")

# --- 60s target on a 20s video must degrade gracefully ---
short = H.score_windows(20.0, segs, rms, cuts, target_duration=60, top_k=3)
print(f"oversized target -> {len(short)} clips (must be 0 or 1 with valid bounds)")
for c in short:
    assert c["end"] <= 20.01

# --- gemini clamp/validation (no API key needed for this part) ---
raw = [
    {"start_time": -5.0, "end_time": 50.0, "title": "A", "description": "d",
     "highlight_reason": "r", "suggested_platform": "TikTok", "engagement_score": 0.9},
    {"start_time": 5.0, "end_time": 8.0, "title": "too short", "description": "d",
     "highlight_reason": "r", "suggested_platform": "TikTok", "engagement_score": 0.8},
    {"start_time": "bad", "end_time": 1, "title": "B", "description": "d",
     "highlight_reason": "r", "suggested_platform": "TikTok", "engagement_score": 0.7},
    {"start_time": 100.0, "end_time": 200.0, "title": "out of range", "description": "d",
     "highlight_reason": "r", "suggested_platform": "TikTok", "engagement_score": 0.6},
]
clean = G._clamp_and_validate(raw, duration=20.0, target=15)
print(f"gemini clamp -> {len(clean)} valid from {len(raw)} raw")
for c in clean:
    assert 0 <= c["start"] < c["end"] <= 20.0, c
    assert c["end"] - c["start"] >= 3, c
# first clip: start clamped to 0, end trimmed to 15 -> valid
assert any(c["start"] == 0.0 for c in clean), clean
# availability honors env (desktop copy ships a local .env with a real key)
import os
_has_key = bool(os.environ.get("GEMINI_API_KEY"))
print(f"gemini available() -> {G.available()} (expected {_has_key}, key present={_has_key})")
assert G.available() == _has_key

print("STEP5 ANALYZERS OK")
