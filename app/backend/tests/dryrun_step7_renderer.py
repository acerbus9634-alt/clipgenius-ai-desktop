"""STEP 7 dry-run: EditProjectState -> filter_complex -> real MP4 renders."""
import sys, pathlib, time, json, subprocess
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))
from app.config import UPLOADS_DIR, EXPORTS_DIR, FFPROBE_BIN
from app.models import db
from app.video_processing import renderer as R

db.init_db()
src = UPLOADS_DIR / "multiscene.mp4"
vid_id = "dryrun7"
db.insert("videos", {"id": vid_id, "filename": "multiscene.mp4", "path": str(src),
                     "duration": 12.53, "width": 1280, "height": 720, "has_audio": 1})
# transcript for subtitle burn-in
db.insert("transcripts", {"video_id": vid_id,
                          "segments": json.dumps([
                              {"start": 0.0, "end": 4.72, "text": "Welcome to Clip Genius."},
                              {"start": 5.52, "end": 8.4, "text": "How do we build short videos?"}]),
                          "rms": "[]", "mode": "whisper"})

def base_state(**over):
    st = {
        "video_id": vid_id,
        "source": {"path": str(src), "duration": 12.53},
        "trim": {"start": 0.5, "end": 8.0},
        "segments": [{"start": 0.5, "end": 8.0}],
        "aspect": "16:9",
        "background": {"mode": "none", "color": "#101014", "image_path": None, "blur": 24},
        "transform": {"scale": 1.0, "x_offset": 0.0, "y_offset": 0.0},
        "filters": {"brightness": 0.0, "contrast": 1.0, "saturation": 1.0, "blur": 0.0, "speed": 1.0},
        "text_overlays": [],
        "subtitles": {"enabled": False, "style": {"font": "Arial", "size": 32, "color": "#ffffff",
                                                   "outline": True, "highlight": "#ffd60a"}},
        "audio": {"original_gain": 1.0, "muted": False, "music_path": None,
                  "music_offset": 0.0, "music_gain": 0.5, "fade_in": 0.0, "fade_out": 0.0},
        "quality": "720p",
        "crf": 28,
    }
    st.update(over)
    return st

def probe(path):
    out = subprocess.run([FFPROBE_BIN, "-v", "error", "-print_format", "json",
                          "-show_streams", "-show_format", str(path)],
                         capture_output=True, check=True, text=True)
    return json.loads(out.stdout)

def run_case(name, state):
    eid = f"dryrun7_{name}"
    t0 = time.time()
    progress = []
    out = R.run_export(state, eid, on_progress=progress.append)
    el = time.time() - t0
    info = probe(out)
    v = next(s for s in info["streams"] if s["codec_type"] == "video")
    a = next((s for s in info["streams"] if s["codec_type"] == "audio"), None)
    dur = float(info["format"]["duration"])
    expect = (state["trim"]["end"] - state["trim"]["start"]) / R._speed_of(state)
    print(f"[{name}] {v['width']}x{v['height']} dur={dur:.2f} (expect {expect:.2f}) "
          f"audio={'yes' if a else 'no'} progress={progress[-1] if progress else '-'} "
          f"{el:.1f}s {out.stat().st_size//1024}KB")
    assert abs(dur - expect) < 0.7, (name, dur, expect)
    assert v["codec_name"] == "h264"
    assert out.stat().st_size > 10000
    return v, a

# A) baseline 16:9
v, a = run_case("base169", base_state())
assert a is not None and a["codec_name"] == "aac"

# B) 9:16 blur background (the signature TikTok look)
v, a = run_case("blur916", base_state(aspect="9:16",
    background={"mode": "blur", "color": "#101014", "image_path": None, "blur": 24}))
assert (v["width"], v["height"]) == (720, 1280), v

# C) 1:1 solid color bg
v, a = run_case("color11", base_state(aspect="1:1",
    background={"mode": "color", "color": "#204080", "image_path": None, "blur": 24}))
assert (v["width"], v["height"]) == (720, 720), v

# D) subtitles + text overlay + EQ + muted
v, a = run_case("subs_eq", base_state(
    subtitles={"enabled": True, "style": {"font": "Arial", "size": 36, "color": "#ffffff",
                                          "outline": True, "highlight": "#ffd60a"}},
    text_overlays=[{"id": "t1", "text": "BIG HOOK", "x": 0.5, "y": 0.1, "size": 60,
                    "color": "#ffd60a", "bold": True, "start": 0.0, "end": 3.0}],
    filters={"brightness": 0.3, "contrast": 1.2, "saturation": 1.4, "blur": 0.0, "speed": 1.0},
    audio={"original_gain": 0.0, "muted": True, "music_path": None, "music_offset": 0.0,
           "music_gain": 0.5, "fade_in": 0.0, "fade_out": 0.0}))
assert a is None, "muted audio must produce no audio stream"

# E) 2x speed -> half duration, audio pitch-shifted via atempo
v, a = run_case("speed2x", base_state(
    filters={"brightness": 0.0, "contrast": 1.0, "saturation": 1.0, "blur": 0.0, "speed": 2.0}))
assert a is not None, "audio must survive speed change"

# F) music mix + fades
music = UPLOADS_DIR / "tts_test.wav"
v, a = run_case("music_mix", base_state(
    audio={"original_gain": 0.4, "muted": False, "music_path": str(music), "music_offset": 1.0,
           "music_gain": 0.6, "fade_in": 1.0, "fade_out": 1.0}))
assert a is not None

# G) zoom + offset transform
v, a = run_case("zoom", base_state(transform={"scale": 1.5, "x_offset": 0.1, "y_offset": -0.05}))

# H) image background (generate a bg image first)
from app.config import FFMPEG_BIN
bgimg = EXPORTS_DIR / "test_bg.jpg"
if not bgimg.exists():
    subprocess.run([FFMPEG_BIN, "-y", "-f", "lavfi", "-i", "gradients=s=1280x720",
                    "-frames:v", "1", str(bgimg)], capture_output=True, timeout=60)
assert bgimg.exists(), "could not generate test bg image"
v, a = run_case("image_bg", base_state(aspect="9:16",
    background={"mode": "image", "color": "#101014", "image_path": str(bgimg), "blur": 24}))
assert (v["width"], v["height"]) == (720, 1280), v

print("STEP7 RENDERER OK (9 cases)")
