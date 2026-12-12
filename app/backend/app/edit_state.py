"""EditProjectState schema + whitelist mutation ops for the AI assistant."""
from typing import Literal

from pydantic import BaseModel, Field


class Trim(BaseModel):
    start: float = 0.0
    end: float = 0.0


class Segment(BaseModel):
    start: float
    end: float


class Background(BaseModel):
    mode: Literal["blur", "color", "image", "none"] = "none"
    color: str = "#101014"
    image_path: str | None = None
    blur: int = Field(24, ge=0, le=100)


class Transform(BaseModel):
    scale: float = Field(1.0, ge=0.5, le=3.0)
    x_offset: float = Field(0.0, ge=-1.0, le=1.0)
    y_offset: float = Field(0.0, ge=-1.0, le=1.0)
    rotation: float = Field(0.0, ge=-180.0, le=180.0)   # preview (deg)
    opacity: float = Field(1.0, ge=0.0, le=1.0)         # preview


class Keyframe(BaseModel):
    """One animated value: time in seconds, value, easing toward the next kf."""
    t: float = Field(0.0, ge=0.0)
    v: float = 0.0
    ease: Literal["linear", "easeIn", "easeOut", "easeInOut"] = "easeInOut"


class Filters(BaseModel):
    brightness: float = Field(0.0, ge=-1.0, le=1.0)
    contrast: float = Field(1.0, ge=0.0, le=2.0)
    saturation: float = Field(0.0, le=3.0)
    blur: float = Field(0.0, ge=0.0, le=50.0)
    speed: float = Field(1.0, ge=0.5, le=2.0)


class TextOverlay(BaseModel):
    id: str
    text: str = Field("", max_length=300)
    x: float = Field(0.5, ge=0.0, le=1.0)
    y: float = Field(0.1, ge=0.0, le=1.0)
    size: int = Field(48, ge=8, le=240)
    color: str = "#ffffff"
    bold: bool = True
    start: float = 0.0
    end: float = 10.0


class SubtitleStyle(BaseModel):
    font: str = "Arial"
    size: int = Field(32, ge=8, le=120)
    color: str = "#ffffff"
    outline: bool = True
    highlight: str = "#ffd60a"


class Subtitles(BaseModel):
    enabled: bool = False
    style: SubtitleStyle = Field(default_factory=SubtitleStyle)


class AudioState(BaseModel):
    original_gain: float = Field(1.0, ge=0.0, le=2.0)
    muted: bool = False
    music_path: str | None = None
    music_offset: float = Field(0.0, ge=0.0)
    music_gain: float = Field(0.5, ge=0.0, le=2.0)
    fade_in: float = Field(0.0, ge=0.0, le=10.0)
    fade_out: float = Field(0.0, ge=0.0, le=10.0)


class Source(BaseModel):
    path: str = ""
    duration: float = 0.0


class EditProjectState(BaseModel):
    """Canonical editor state — one JSON object synced with the backend."""
    video_id: str | None = None
    source: Source = Field(default_factory=Source)
    trim: Trim = Field(default_factory=Trim)
    segments: list[Segment] = Field(default_factory=list)
    aspect: Literal["9:16", "16:9", "1:1"] = "16:9"
    background: Background = Field(default_factory=Background)
    transform: Transform = Field(default_factory=Transform)
    # keyframe tracks: "transform.scale" | "transform.x_offset" |
    # "transform.y_offset" | "rotation" | "opacity" -> [{t, v, ease}]
    keyframes: dict[str, list[Keyframe]] = Field(default_factory=dict)
    filters: Filters = Field(default_factory=Filters)
    text_overlays: list[TextOverlay] = Field(default_factory=list)
    subtitles: Subtitles = Field(default_factory=Subtitles)
    audio: AudioState = Field(default_factory=AudioState)
    quality: Literal["720p", "1080p"] = "1080p"
    crf: int = Field(23, ge=14, le=34)


# --------------------------------------------------------------------------- #
# Whitelisted AI mutations — the ONLY ops the assistant may apply.
# --------------------------------------------------------------------------- #
class Mutation(BaseModel):
    op: str
    # op-specific fields (all optional, validated per-op below)
    aspect: Literal["9:16", "16:9", "1:1"] | None = None
    mode: Literal["blur", "color", "image", "none"] | None = None
    color: str | None = None
    brightness: float | None = None
    contrast: float | None = None
    saturation: float | None = None
    enabled: bool | None = None
    quality: Literal["720p", "1080p"] | None = None
    bold: bool | None = None


ALLOWED_OPS = {
    "set_aspect", "set_background", "set_brightness", "set_contrast",
    "set_saturation", "set_bold_subtitles", "set_subtitles_enabled",
    "set_quality", "enable_blur_bg",
}


def apply_mutation(state: EditProjectState, mut: Mutation) -> EditProjectState:
    """Apply a whitelisted mutation. Raises ValueError on unknown op/None args."""
    if mut.op not in ALLOWED_OPS:
        raise ValueError(f"op '{mut.op}' is not in the whitelist")
    data = state.model_dump()

    if mut.op == "set_aspect":
        if mut.aspect is None: raise ValueError("set_aspect requires 'aspect'")
        data["aspect"] = mut.aspect
    elif mut.op == "set_background":
        if mut.mode is None: raise ValueError("set_background requires 'mode'")
        data["background"]["mode"] = mut.mode
        if mut.color: data["background"]["color"] = mut.color
    elif mut.op == "enable_blur_bg":
        data["background"]["mode"] = "blur"
    elif mut.op == "set_brightness":
        if mut.brightness is None: raise ValueError("set_brightness requires 'brightness'")
        data["filters"]["brightness"] = max(-1.0, min(1.0, mut.brightness))
    elif mut.op == "set_contrast":
        if mut.contrast is None: raise ValueError("set_contrast requires 'contrast'")
        data["filters"]["contrast"] = max(0.0, min(2.0, mut.contrast))
    elif mut.op == "set_saturation":
        if mut.saturation is None: raise ValueError("set_saturation requires 'saturation'")
        data["filters"]["saturation"] = max(0.0, min(3.0, mut.saturation))
    elif mut.op == "set_bold_subtitles":
        data["subtitles"]["style"]["bold"] = True if mut.bold is None else mut.bold
        data["subtitles"]["enabled"] = True
    elif mut.op == "set_subtitles_enabled":
        if mut.enabled is None: raise ValueError("set_subtitles_enabled requires 'enabled'")
        data["subtitles"]["enabled"] = mut.enabled
    elif mut.op == "set_quality":
        if mut.quality is None: raise ValueError("set_quality requires 'quality'")
        data["quality"] = mut.quality

    return EditProjectState.model_validate(data)


# --------------------------------------------------------------------------- #
# Rule-based chat command parser (works fully offline)
# --------------------------------------------------------------------------- #
def parse_chat_command(state: EditProjectState, message: str) -> tuple[EditProjectState, str] | None:
    """Map natural-language editing commands to mutations. None = unrecognized."""
    m = message.lower().strip()
    try:
        if any(k in m for k in ("blur", "blurred")) and "background" in m:
            return apply_mutation(state, Mutation(op="enable_blur_bg")), \
                "Done — background set to blurred."
        if "9:16" in m or "vertical" in m or "portrait" in m or "tiktok" in m:
            return apply_mutation(state, Mutation(op="set_aspect", aspect="9:16")), \
                "Done — converted to 9:16 (vertical)."
        if "16:9" in m or "horizontal" in m or "landscape" in m or "youtube" in m:
            return apply_mutation(state, Mutation(op="set_aspect", aspect="16:9")), \
                "Done — converted to 16:9 (landscape)."
        if "1:1" in m or "square" in m or "instagram" in m:
            return apply_mutation(state, Mutation(op="set_aspect", aspect="1:1")), \
                "Done — converted to 1:1 (square)."
        if "subtitle" in m and any(k in m for k in ("on", "enable", "add", "show")):
            return apply_mutation(state, Mutation(op="set_subtitles_enabled", enabled=True)), \
                "Done — subtitles enabled."
        if "subtitle" in m and any(k in m for k in ("off", "disable", "hide", "remove")):
            return apply_mutation(state, Mutation(op="set_subtitles_enabled", enabled=False)), \
                "Done — subtitles disabled."
        if "bold" in m and "subtitle" in m or "bold caption" in m:
            return apply_mutation(state, Mutation(op="set_bold_subtitles")), \
                "Done — subtitles enabled with bold styling."
        if "bright" in m:
            return apply_mutation(state, Mutation(op="set_brightness", brightness=0.25)), \
                "Done — brightness increased."
        if "dark" in m or "dim" in m:
            return apply_mutation(state, Mutation(op="set_brightness", brightness=-0.25)), \
                "Done — brightness decreased."
        if "vivid" in m or "colorful" in m or "saturat" in m:
            return apply_mutation(state, Mutation(op="set_saturation", saturation=1.4)), \
                "Done — saturation boosted for more vivid colors."
        if "720" in m:
            return apply_mutation(state, Mutation(op="set_quality", quality="720p")), \
                "Done — export quality set to 720p (faster render)."
        if "1080" in m:
            return apply_mutation(state, Mutation(op="set_quality", quality="1080p")), \
                "Done — export quality set to 1080p."
        if "solid" in m or "color background" in m:
            return apply_mutation(state, Mutation(op="set_background", mode="color")), \
                "Done — background set to solid color."
        if "plain" in m or "no background" in m or "remove background" in m:
            return apply_mutation(state, Mutation(op="set_background", mode="none")), \
                "Done — background layer removed (letterbox)."
    except ValueError as e:
        return None, f"Couldn't apply that: {e}"
    return None
