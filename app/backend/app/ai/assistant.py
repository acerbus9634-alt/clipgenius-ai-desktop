"""AI editing assistant: rule-based suggestion cards + offline chat.

Suggestions are computed from observable state (aspect vs source, missing
subtitles, flat EQ, silence, etc.). Every card carries a whitelisted mutation
so applying it can never corrupt EditProjectState.
"""
from ..edit_state import EditProjectState, parse_chat_command


def generate_suggestions(state: EditProjectState,
                         clip: dict | None = None) -> list[dict]:
    """Rule-based, deterministic suggestion cards."""
    cards: list[dict] = []

    # 1) vertical target with landscape source (or vice versa)
    if state.aspect == "9:16" and state.background.mode in ("none",):
        cards.append({
            "id": "s1",
            "problem": "Landscape source shown on a vertical canvas with plain black bars",
            "recommendation": "Switch to 9:16 with a blurred background",
            "reason": "Vertical feeds (TikTok/Reels/Shorts) penalize empty letterboxed frames; "
                      "a blurred backdrop keeps context and fills the screen.",
            "auto_apply": True,
            "mutation": {"op": "enable_blur_bg"},
        })
    if state.aspect == "16:9" and clip and clip.get("suggested_platform") in ("TikTok", "Instagram Reels"):
        cards.append({
            "id": "s1",
            "problem": "Clip is recommended for vertical platforms but frame is 16:9",
            "recommendation": "Convert to 9:16",
            "reason": f"Platform {clip['suggested_platform']} favors full-screen vertical video.",
            "auto_apply": True,
            "mutation": {"op": "set_aspect", "aspect": "9:16"},
        })

    # 2) subtitles
    if not state.subtitles.enabled:
        reason_extra = ""
        if clip:
            reason_extra = f" Clip highlight: “{(clip.get('title') or '')[:60]}”."
        cards.append({
            "id": "s2",
            "problem": "No captions on the clip",
            "recommendation": "Enable styled subtitles",
            "reason": "Most short-form viewers watch without sound; captions boost completion "
                      "rates and hook retention." + reason_extra,
            "auto_apply": True,
            "mutation": {"op": "set_subtitles_enabled", "enabled": True},
        })

    # 3) flat / dull color
    if state.filters.saturation <= 1.05 and state.filters.contrast <= 1.05:
        cards.append({
            "id": "s3",
            "problem": "Color profile looks flat (no contrast or saturation boost)",
            "recommendation": "Punch up saturation to 1.25 and contrast to 1.1",
            "reason": "Slight EQ makes thumbnails and feeds pop without looking overprocessed.",
            "auto_apply": True,
            "mutation": {"op": "set_saturation", "saturation": 1.25},
        })

    # 4) brightness extremes
    if state.filters.brightness < -0.05:
        cards.append({
            "id": "s4",
            "problem": "Brightness is below neutral — footage may read as underexposed",
            "recommendation": "Reset brightness toward 0.0",
            "reason": "Dark frames lose detail on phone screens in daylight.",
            "auto_apply": True,
            "mutation": {"op": "set_brightness", "brightness": 0.0},
        })

    # 5) export quality vs speed
    trim_len = state.trim.end - state.trim.start
    if state.quality == "1080p" and trim_len <= 30:
        cards.append({
            "id": "s5",
            "problem": "1080p export selected for a short clip — render will be slower",
            "recommendation": "Drop to 720p for faster iteration",
            "reason": "720p is accepted by every short-form platform and renders ~2x faster "
                      "while you're still experimenting.",
            "auto_apply": True,
            "mutation": {"op": "set_quality", "quality": "720p"},
        })

    # 6) very long trim for short-form (manual confirmation required)
    if trim_len > 90:
        cards.append({
            "id": "s6",
            "problem": f"Selected range is {trim_len:.0f}s — too long for short-form hooks",
            "recommendation": "Re-trim to 15–60s around the strongest moment",
            "reason": "Short-form algorithms favor tight 15–60s loops; re-trimming needs your "
                      "confirmation of which moment to keep.",
            "auto_apply": False,
            "mutation": None,
        })

    # 7) zoomed-in transform loses resolution
    if state.transform.scale > 1.8:
        cards.append({
            "id": "s7",
            "problem": f"Zoom is {state.transform.scale:.1f}x — heavy crop may soften the image",
            "recommendation": "Reduce zoom to ≤1.5x",
            "reason": "Extreme digital zoom amplifies compression artifacts on 720p sources.",
            "auto_apply": False,
            "mutation": None,
        })

    # 8) muted with no music
    if (state.audio.muted or state.audio.original_gain <= 0) and not state.audio.music_path:
        cards.append({
            "id": "s8",
            "problem": "Original audio is muted and no background music is set — the export will be silent",
            "recommendation": "Unmute original audio or add a music track",
            "reason": "Silent videos get skipped in autoplay feeds.",
            "auto_apply": False,
            "mutation": None,
        })

    return cards


def run_chat(state: EditProjectState, message: str) -> tuple[EditProjectState, str]:
    """Offline rule-based command parser with a helpful fallback reply."""
    result = parse_chat_command(state, message)
    if result:
        return result
    return state, ("I can do that offline: try “make background blurred”, "
                   "“convert to 9:16”, “enable subtitles”, “make it brighter”, "
                   "“more vivid colors”, or “set quality to 720p”.")
