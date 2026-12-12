"""STEP 13 dry-run (ClipGenius Desktop Pro): keyframed export animation path.

Covers the ffmpeg-validated primitives wired into renderer.build_filter_complex:
  1) kf_expression: piecewise easing, hold semantics, dedupe (structural)
  2) static path regression: no keyframes -> no zoompan/rotate/geq in graph
  3) animated path: every track type maps to its validated primitive
  4) REAL render: rotation + opacity + x-offset keyframes over a red canvas
     -> motion, red bleed-through (opacity), transparent rotation corners
  5) REAL render: scale keyframes (zoompan out_time) -> duration preserved
     (no retime = no audio-sync drift) + zoom motion present

Run (from app root):  python backend/tests/dryrun_step13_keyframes.py
"""
import pathlib
import shutil
import subprocess
import sys

from PIL import Image

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))
from app.config import EXPORTS_DIR, FFMPEG_BIN           # noqa: E402
from app.edit_state import EditProjectState               # noqa: E402
from app.models import db                                 # noqa: E402
from app.video_processing import renderer                 # noqa: E402

db.init_db()
assert FFMPEG_BIN, "ffmpeg required"

FFPROBE = str(pathlib.Path(FFMPEG_BIN).with_name("ffprobe.exe"))
if not pathlib.Path(FFPROBE).exists():
    FFPROBE = shutil.which("ffprobe") or ""

TMP = EXPORTS_DIR
passed = []


def ok(name: str) -> None:
    passed.append(name)
    print(f"  PASS {name}")


# --------------------------------------------------------------------------- #
# fixture: sample video row (created by step2)
# --------------------------------------------------------------------------- #
row = next(iter(db.query("SELECT * FROM videos WHERE path LIKE '%sample_synth%'")), None)
assert row, "sample_synth row missing - run dryrun_step2 first"
src = pathlib.Path(row["path"])
VID = row["id"]
DUR = min(float(row["duration"]), 6.0)
print(f"fixture: {src.name} duration={row['duration']}s (using {DUR:.2f}s trim)")


def base_state(**over) -> dict:
    st = {
        "video_id": VID,
        "source": {"path": "", "duration": float(row["duration"])},
        "trim": {"start": 0.0, "end": DUR},
        "segments": [{"start": 0.0, "end": DUR}],
        "aspect": "16:9",
        "background": {"mode": "color", "color": "#ff0000",
                       "image_path": None, "blur": 24},
        "transform": {"scale": 1.0, "x_offset": 0.0, "y_offset": 0.0,
                      "rotation": 0.0, "opacity": 1.0},
        "keyframes": {},
        "filters": {"brightness": 0.0, "contrast": 1.0, "saturation": 1.0,
                    "blur": 0.0, "speed": 1.0},
        "text_overlays": [],
        "subtitles": {"enabled": False,
                      "style": {"font": "Arial", "size": 32, "color": "#ffffff",
                                "outline": True, "highlight": "#ffd60a"}},
        "audio": {"original_gain": 1.0, "muted": True, "music_path": None,
                  "music_offset": 0.0, "music_gain": 0.5,
                  "fade_in": 0.0, "fade_out": 0.0},
        "quality": "720p",
        "crf": 28,
    }
    st.update(over)
    return st


def probe(path: pathlib.Path, entry: str) -> str:
    if not FFPROBE:
        return ""
    p = subprocess.run([FFPROBE, "-v", "error", "-select_streams", "v:0",
                        "-show_entries", entry, "-of", "csv=p=0", str(path)],
                       capture_output=True, text=True)
    return p.stdout.strip()


def grab(path: pathlib.Path, ss: float, tag: str) -> Image.Image:
    out = TMP / f"t13_{tag}.png"
    subprocess.run([FFMPEG_BIN, "-y", "-hide_banner", "-loglevel", "error",
                    "-ss", f"{ss:.3f}", "-i", str(path), "-frames:v", "1", str(out)],
                   capture_output=True)
    assert out.exists(), f"frame grab failed: {tag}"
    return Image.open(out).convert("RGB")


def redness(px) -> float:
    return px[0] - (px[1] + px[2]) / 2.0


def diff_count(a: Image.Image, b: Image.Image, step: int = 8) -> int:
    pa, pb = a.load(), b.load()
    return sum(1 for y in range(0, a.height, step) for x in range(0, a.width, step)
               if pa[x, y] != pb[x, y])


# --------------------------------------------------------------------------- #
# 1) kf_expression structure
# --------------------------------------------------------------------------- #
assert renderer.kf_expression([], "t") is None
assert renderer.kf_expression([{"t": 1.0, "v": 0.5, "ease": "linear"}], "t") == "0.5000"
two = renderer.kf_expression(
    [{"t": 0.0, "v": 0.0, "ease": "easeInOut"},
     {"t": 2.0, "v": 1.0, "ease": "linear"}], "out_time")
assert "if(lt(out_time,0.0000)" in two and "out_time" in two, two
assert "'" not in two, "expression must not contain quotes (caller wraps it)"
# duplicate times collapse, last wins
assert renderer.kf_expression([{"t": 1, "v": 1}, {"t": 1, "v": 9}], "t") == "9.0000"
# every easing name produces a valid fragment
for ease in ("linear", "easeIn", "easeOut", "easeInOut", "bogus"):
    frag = renderer._ease_ff(ease, "u")
    assert "u" in frag and "'" not in frag, (ease, frag)
ok("kf_expression structure (piecewise/easing/dedupe/quote-safe)")

# --------------------------------------------------------------------------- #
# 2) static regression: no keyframes -> legacy graph untouched
# --------------------------------------------------------------------------- #
plan = renderer.build_filter_complex(base_state(), 1280, 720, DUR, False, None,
                                     bg_input_idx=1, src_fps=30)
flt = plan["filter"]
assert "zoompan" not in flt and "rotate" not in flt and "geq" not in flt, "static path polluted"
assert "overlay=" in flt and plan["video_map"] == "[vout]", flt[-200:]
ok("static path unchanged without keyframes")

# --------------------------------------------------------------------------- #
# 3) animated path: primitives present per track
# --------------------------------------------------------------------------- #
anim = base_state(keyframes={
    "transform.scale": [{"t": 0, "v": 1, "ease": "linear"},
                        {"t": DUR, "v": 2, "ease": "linear"}],
    "rotation": [{"t": 0, "v": 0, "ease": "easeInOut"},
                 {"t": DUR, "v": 60, "ease": "linear"}],
    "opacity": [{"t": 0, "v": 1, "ease": "linear"},
                {"t": DUR, "v": 0.3, "ease": "linear"}],
    "transform.x_offset": [{"t": 0, "v": 0, "ease": "easeInOut"},
                           {"t": DUR, "v": 0.3, "ease": "linear"}],
})
plan_a = renderer.build_filter_complex(anim, 1280, 720, DUR, False, None,
                                       bg_input_idx=1, src_fps=30)
fa = plan_a["filter"]
for prim in ("zoompan", "rotate", "geq", "overlay", "out_time",
             "fillcolor=none", "'r(X,Y)'", "main_w-overlay_w"):
    assert prim in fa, f"missing primitive: {prim}"
# contract round-trip: the very state the frontend posts must validate
EditProjectState.model_validate(anim)
ok("animated graph has zoompan/rotate/geq/overlay + contract round-trip")

# --------------------------------------------------------------------------- #
# 4) REAL render: rotation + opacity + position keyframes over red canvas
# --------------------------------------------------------------------------- #
st_anim = base_state(keyframes={
    "rotation": [{"t": 0, "v": 0, "ease": "easeInOut"},
                 {"t": DUR, "v": 60, "ease": "linear"}],
    "opacity": [{"t": 0, "v": 1, "ease": "linear"},
                {"t": DUR, "v": 0.3, "ease": "linear"}],
    "transform.x_offset": [{"t": 0, "v": 0, "ease": "easeInOut"},
                           {"t": DUR, "v": 0.25, "ease": "linear"}],
})
exp1 = renderer.run_export(st_anim, "t13_anim", fmt="mp4")
assert exp1.exists() and exp1.stat().st_size > 20_000, exp1
d1 = probe(exp1, "format=duration")
if d1:
    assert abs(float(d1) - DUR) < 0.35, f"duration {d1} != {DUR}"
    ok(f"render #1 (rot+opacity+pan) duration {float(d1):.2f}s ~ {DUR:.2f}s")

s_frame = grab(exp1, 0.05, "a_start")
e_frame = grab(exp1, max(0.05, DUR - 0.15), "a_end")
motion = diff_count(s_frame, e_frame)
assert motion > 50, f"frames nearly identical ({motion} px) - animation missing"
ok(f"render #1 motion: {motion} sampled pixels differ")

sc = s_frame.load()[s_frame.width // 2, s_frame.height // 2]
ec = e_frame.load()[e_frame.width // 2, e_frame.height // 2]
assert redness(ec) > redness(sc) + 40, (
    f"opacity fade missing: start={sc} redness={redness(ec):.0f} "
    f"end={ec} redness={redness(sc):.0f}")
ok(f"render #1 opacity bleed: center {sc} -> {ec}")

corner = (4, 4)
end_corner_px = e_frame.load()[corner]
assert redness(end_corner_px) > 100, (
    f"rotation corner not transparent: {end_corner_px} (expected red bg)")
ok(f"render #1 rotation corner shows bg: {end_corner_px}")

# --------------------------------------------------------------------------- #
# 5) REAL render: scale keyframes via zoompan out_time
# --------------------------------------------------------------------------- #
st_scale = base_state(
    background={"mode": "none", "color": "#101014", "image_path": None, "blur": 24},
    keyframes={"transform.scale": [{"t": 0, "v": 1, "ease": "easeInOut"},
                                   {"t": DUR, "v": 2, "ease": "easeInOut"}]},
)
fps = renderer._probe_fps(src)
if fps:
    ok(f"source fps probed: {fps:.2f}")
exp2 = renderer.run_export(st_scale, "t13_scale", fmt="mp4")
assert exp2.exists() and exp2.stat().st_size > 20_000, exp2
d2 = probe(exp2, "format=duration")
if d2:
    # zoompan must NOT retime the stream (V4: duration preserved = sync safe)
    assert abs(float(d2) - DUR) < 0.35, f"zoompan retimed output: {d2} vs {DUR}"
    ok(f"render #2 (scale/zoompan) duration {float(d2):.2f}s ~ {DUR:.2f}s (no retime)")
s2 = grab(exp2, 0.05, "b_start")
e2 = grab(exp2, max(0.05, DUR - 0.15), "b_end")
m2 = diff_count(s2, e2)
assert m2 > 50, f"zoom motion missing ({m2} px)"
ok(f"render #2 zoom motion: {m2} sampled pixels differ")

print(f"\nSTEP 13 ALL PASS ({len(passed)} checks)")
