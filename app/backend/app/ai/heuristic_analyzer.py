"""Step 6B: rule-based heuristic moment scoring (local fallback mode).

Scores sliding windows using observable speech, punctuation, and energy signals.
Output schema is IDENTICAL to the Gemini analyzer so downstream code has zero
special cases: [{'start','end','title','description','highlight_reason',
                  'suggested_platform','engagement_score'}]
"""
import re
from ..models import db

TARGET_PRESETS = (15, 30, 45, 60)
HOOK_WORDS = {
    "why", "how", "stop", "never", "secret", "mistake", "hack", "trick",
    "truth", "nobody", "everyone", "warning", "avoid", "best", "worst",
    "instantly", "actually", "imagine", "listen", "important",
}
PLATFORM_BY_LEN = {15: "YouTube Shorts", 30: "TikTok", 45: "Instagram Reels", 60: "YouTube Shorts"}


def _wpm(segments: list[dict], start: float, end: float) -> float:
    words = 0
    for s in segments:
        if s["end"] <= start or s["start"] >= end:
            continue
        words += len(s["text"].split())
    return words / max((end - start) / 60.0, 0.01)


def _window_text(segments: list[dict], start: float, end: float) -> str:
    return " ".join(s["text"] for s in segments
                    if not (s["end"] <= start or s["start"] >= end)).strip()


def _hook_score(text: str) -> float:
    words = re.findall(r"[a-z']+", text.lower())
    if not words:
        return 0.0
    hits = sum(1 for w in words if w in HOOK_WORDS)
    score = min(hits / 3.0, 1.0)
    if "?" in text:
        score = min(score + 0.3, 1.0)
    if text and text.lstrip()[0].isdigit():
        score = min(score + 0.2, 1.0)  # "5 ways to..." style listicle
    return score


def _energy_score(rms: list[dict], start: float, end: float) -> float:
    vals = [e["v"] for e in rms if start <= e["t"] < end]
    if not vals:
        return 0.3
    return min(sum(vals) / len(vals) / 0.7, 1.0)


def _scene_score(cuts: list[float], start: float, end: float) -> float:
    """Reward windows that begin near a visual cut (clean opening)."""
    if not cuts:
        return 0.3
    nearest = min(abs(c - start) for c in cuts)
    return max(0.0, 1.0 - nearest / 2.0)


def _title_from(text: str, fallback: str) -> str:
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return fallback
    # pick the most title-like sentence: longest meaningful chunk, not the first
    sentences = [s.strip() for s in re.split(r"[.!?]+", text) if len(s.strip()) > 8]
    chunk = max(sentences, key=len) if sentences else text
    # if it starts mid-phrase, use the whole text head instead
    if len(chunk) < 15:
        chunk = text
    if len(chunk) > 60:
        chunk = chunk[:57].rstrip() + "…"
    return chunk[:80]


def score_windows(
    duration: float,
    segments: list[dict],
    rms: list[dict],
    cuts: list[float],
    target_duration: int = 30,
    top_k: int = 3,
) -> list[dict]:
    """Slide a target_duration window in 1s steps, score, pick top-K non-overlapping."""
    target = min(max(int(target_duration), 5), 60)
    if duration <= 1:
        return []

    max_start = max(0.0, duration - target)
    candidates = []
    t = 0.0
    while t <= max_start + 0.001:
        start, end = t, min(t + target, duration)
        if end - start >= min(target, 5):
            text = _window_text(segments, start, end)
            speech_ratio = (1 if text else 0)
            # If transcript exists, require some speech in the window
            score = (
                0.35 * _hook_score(text)
                + 0.25 * _energy_score(rms, start, end)
                + 0.20 * _scene_score(cuts, start, end)
                + 0.10 * min(_wpm(segments, start, end) / 160.0, 1.0)
                + 0.10 * speech_ratio
            )
            candidates.append({
                "start": round(start, 2),
                "end": round(end, 2),
                "score": round(min(score, 1.0), 4),
                "text": text,
            })
        t += 1.0

    if not candidates:
        return []
    candidates.sort(key=lambda c: c["score"], reverse=True)

    picked: list[dict] = []
    for c in candidates:
        if len(picked) >= top_k:
            break
        # non-overlap with 1s breathing room
        if any(c["end"] > p["start"] + 1 and c["start"] < p["end"] - 1 for p in picked):
            continue
        picked.append(c)

    # fallback: if overlap filtering was too strict, relax it
    if len(picked) < min(top_k, 2):
        picked = []
        for c in candidates:
            if len(picked) >= top_k:
                break
            if any(c["end"] > p["start"] and c["start"] < p["end"] for p in picked):
                continue
            picked.append(c)

    results = []
    for i, c in enumerate(picked):
        text = c["text"] or f"Highlight {i + 1} at {int(c['start'])}s"
        hook = _hook_score(c["text"])
        energy = _energy_score(rms, c["start"], c["end"])
        reasons = []
        if hook >= 0.3:
            reasons.append("question/list hook")
        if energy >= 0.55:
            reasons.append("high speech energy")
        if _scene_score(cuts, c["start"], c["end"]) >= 0.6:
            reasons.append("clean scene-boundary opening")
        if not reasons:
            reasons.append("balanced pacing")
        results.append({
            "start": c["start"],
            "end": c["end"],
            "title": _title_from(c["text"], f"Highlight {i + 1}"),
            "description": (c["text"][:180] or "Rule-based highlight selection").strip(),
            "highlight_reason": "High " + " + ".join(reasons) if len(reasons) > 1
 else reasons[0].capitalize(),
            "suggested_platform": PLATFORM_BY_LEN.get(target, "TikTok"),
            "engagement_score": c["score"],
        })
    return results


def analyze(video_id: str, target_duration: int = 30, top_k: int = 3) -> list[dict]:
    """Entry point used by the API. Reads cached transcript/scenes from SQLite."""
    import json
    tr = db.get("transcripts", "video_id", video_id) or {}
    sc = db.get("scenes", "video_id", video_id) or {}
    vid = db.get("videos", "id", video_id) or {}
    segments = json.loads(tr.get("segments") or "[]")
    rms = json.loads(tr.get("rms") or "[]")
    cuts = json.loads(sc.get("cuts") or "[]")
    duration = float(vid.get("duration") or 0)
    return score_windows(duration, segments, rms, cuts, target_duration, top_k)
