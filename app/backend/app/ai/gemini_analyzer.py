"""Step 6A: Gemini API transcript analysis (structured JSON output).

Active only when GEMINI_API_KEY is configured. Sends timestamped transcript
segments + scene cuts to Gemini to rank self-contained hooks / Q&As.

Output schema is IDENTICAL to heuristic_analyzer.score_windows so downstream
clip slicing and UI rendering need zero special cases.

Uses plain HTTPS REST (no SDK dependency) via httpx.
"""
import json
import re

import httpx

from ..config import GEMINI_API_KEY, GEMINI_MODEL

ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

SYSTEM_PROMPT = """You are a short-form video editor that finds the best moments in a long video.
You will receive timestamped transcript segments and scene-cut timestamps.
Select self-contained highlight windows (hooks, punchlines, complete Q&As).

Rules:
- start_time/end_time MUST be inside [0, video_duration] and the window length MUST be
  within ±15% of the requested target_duration seconds.
- Prefer windows that open on a question/hook or a scene cut and end on a natural pause.
- Each window must make sense without the surrounding context.
- Return ONLY valid JSON matching the schema. No markdown, no commentary.
"""

JSON_SCHEMA = {
    "type": "object",
    "properties": {
        "clips": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "start_time": {"type": "number"},
                    "end_time": {"type": "number"},
                    "title": {"type": "string"},
                    "description": {"type": "string"},
                    "highlight_reason": {"type": "string"},
                    "suggested_platform": {"type": "string"},
                    "engagement_score": {"type": "number"},
                },
                "required": ["start_time", "end_time", "title", "description",
                             "highlight_reason", "suggested_platform", "engagement_score"],
            },
        }
    },
    "required": ["clips"],
}


def available() -> bool:
    return bool(GEMINI_API_KEY)


def _user_prompt(duration: float, segments: list[dict], cuts: list[float],
                 target_duration: int, top_k: int) -> str:
    # Keep prompts fast: cap transcript size (roughly 15-min windows for long videos)
    max_segments = 400
    shown = segments[:max_segments]
    truncated = len(segments) > max_segments
    payload = {
        "video_duration_seconds": round(duration, 1),
        "requested_clip_duration_seconds": target_duration,
        "minimum_clips": top_k,
        "scene_cut_timestamps": cuts[:80],
        "transcript_segments": [
            {"start": s["start"], "end": s["end"], "text": s["text"]} for s in shown
        ],
        "transcript_truncated": truncated,
    }
    return json.dumps(payload, ensure_ascii=False)


def _clamp_and_validate(clips: list[dict], duration: float, target: int) -> list[dict]:
    """Strictly enforce timestamps inside video + target length window."""
    lo, hi = target * 0.85, target * 1.15
    clean = []
    for c in clips:
        try:
            start = float(c["start_time"])
            end = float(c["end_time"])
        except (KeyError, TypeError, ValueError):
            continue
        if end <= start:
            continue
        # clamp into bounds
        start = max(0.0, min(start, duration))
        end = max(0.0, min(end, duration))
        length = end - start
        if length < 3:
            continue
        if length > hi:  # trim to target from the start
            end = min(duration, start + target)
        if end - start < lo and start >= (target - lo):
            start = max(0.0, end - target)
        if end - start < 3:
            continue
        clean.append({
            "start": round(start, 2),
            "end": round(end, 2),
            "title": str(c.get("title") or "Highlight")[:80],
            "description": str(c.get("description") or "")[:300],
            "highlight_reason": str(c.get("highlight_reason") or "")[:200],
            "suggested_platform": str(c.get("suggested_platform") or "TikTok")[:40],
            "engagement_score": max(0.0, min(float(c.get("engagement_score") or 0.5), 1.0)),
        })
    # de-dup identical windows, keep order of score desc
    clean.sort(key=lambda x: x["engagement_score"], reverse=True)
    dedup, seen = [], set()
    for c in clean:
        key = (round(c["start"]), round(c["end"]))
        if key in seen:
            continue
        seen.add(key)
        dedup.append(c)
    return dedup


def analyze(duration: float, segments: list[dict], cuts: list[float],
            target_duration: int = 30, top_k: int = 3,
            timeout: float = 45.0) -> list[dict]:
    """Returns scored clips (same schema as heuristic) or raises on any failure."""
    if not available():
        raise RuntimeError("GEMINI_API_KEY not configured")
    if not segments:
        raise RuntimeError("No transcript to analyze")

    body = {
        "systemInstruction": {"parts": [{"text": SYSTEM_PROMPT}]},
        "contents": [{"parts": [{"text": _user_prompt(duration, segments, cuts,
                                                      target_duration, top_k)}]}],
        "generationConfig": {
            "response_mime_type": "application/json",
            "response_schema": JSON_SCHEMA,
            # NOTE: no `temperature` — deprecated for Gemini 3+ models (2026-07-21)
        },
    }
    url = ENDPOINT.format(model=GEMINI_MODEL)
    resp = httpx.post(url, params={"key": GEMINI_API_KEY}, json=body, timeout=timeout)
    resp.raise_for_status()
    data = resp.json()
    text = "".join(p.get("text", "") for p in
                   data.get("candidates", [{}])[0].get("content", {}).get("parts", []))
    if not text:
        raise RuntimeError("Gemini returned empty response")
    # strip accidental markdown fences
    text = re.sub(r"^```(?:json)?|```$", "", text.strip(), flags=re.MULTILINE).strip()
    parsed = json.loads(text)
    clips = parsed.get("clips", parsed if isinstance(parsed, list) else [])
    clean = _clamp_and_validate(clips, duration, target_duration)
    if not clean:
        raise RuntimeError("Gemini produced no valid clips")
    return clean[:top_k]
