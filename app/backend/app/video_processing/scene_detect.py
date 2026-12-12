"""Step 5: visual scene-cut detection + audio energy peaks.

OpenCV path: sample ~2 FPS at 320px width (20x faster than full decode).
Fallback path: ffmpeg scene-change filter if OpenCV fails.
Also merges audio RMS peaks so callers get one "energy" view.
"""
import subprocess
from pathlib import Path

import cv2

from ..config import FFMPEG_BIN

SAMPLE_WIDTH = 320
SAMPLE_FPS = 2.0
SCENE_THRESHOLD = 30.0  # mean HSV histogram delta -> cut


def detect_cuts(src: Path, duration: float) -> list[float]:
    """Return sorted timestamps (s) of visual cuts. Empty list = no cuts found."""
    cuts = _cuts_opencv(src, duration)
    if not cuts:
        cuts = _cuts_ffmpeg(src, duration)
    return cuts


def _cuts_opencv(src: Path, duration: float) -> list[float]:
    cap = cv2.VideoCapture(str(src))
    if not cap.isOpened():
        return []
    try:
        native_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        step = max(1, int(round(native_fps / SAMPLE_FPS)))  # sample ~2fps
        prev_hist = None
        cuts: list[float] = []
        idx = 0
        while True:
            ok = cap.grab()
            if not ok:
                break
            if idx % step == 0:
                ok, frame = cap.retrieve()
                if not ok:
                    break
                frame = cv2.resize(frame, (SAMPLE_WIDTH, int(
                    frame.shape[0] * SAMPLE_WIDTH / max(frame.shape[1], 1))))
                hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
                # 2D hue-saturation histogram, normalized
                hist = cv2.calcHist([hsv], [0, 1], None, [24, 32], [0, 180, 0, 256])
                cv2.normalize(hist, hist, norm_type=cv2.NORM_L1)
                if prev_hist is not None:
                    delta = float(cv2.compareHist(prev_hist, hist, cv2.HISTCMP_BHATTACHARYYA)) * 100
                    if delta > SCENE_THRESHOLD:
                        t = idx / native_fps
                        # ignore cuts closer than 0.5s to the previous one
                        if not cuts or t - cuts[-1] > 0.5:
                            cuts.append(round(t, 2))
                prev_hist = hist
            idx += 1
        return [c for c in cuts if 0 < c < duration]
    finally:
        cap.release()


def _cuts_ffmpeg(src: Path, duration: float) -> list[float]:
    """Fallback: ffmpeg select=gt(scene,0.4)."""
    if not FFMPEG_BIN:
        return []
    cmd = [
        FFMPEG_BIN, "-i", str(src), "-vf", "select='gt(scene,0.4)',showinfo",
        "-f", "null", "-",
    ]
    try:
        r = subprocess.run(cmd, capture_output=True, timeout=600, text=True, errors="ignore")
    except Exception:  # noqa: BLE001
        return []
    import re
    cuts = []
    for m in re.finditer(r"pts_time:([0-9.]+)", r.stderr or ""):
        t = float(m.group(1))
        if 0 < t < duration and (not cuts or t - cuts[-1] > 0.5):
            cuts.append(round(t, 2))
    return cuts


def audio_peaks(rms: list[dict], min_v: float = 0.6) -> list[float]:
    """Timestamps where normalized RMS energy is high."""
    return [e["t"] for e in rms if e.get("v", 0) >= min_v]


def energy_intervals(rms: list[dict], duration: float) -> list[tuple[float, float]]:
    """Merge consecutive high-energy 1s buckets into [start, end] intervals."""
    intervals: list[tuple[float, float]] = []
    start = None
    for e in rms:
        hot = e.get("v", 0) >= 0.55
        if hot and start is None:
            start = e["t"]
        elif not hot and start is not None:
            intervals.append((start, e["t"]))
            start = None
    if start is not None:
        intervals.append((start, min(duration, start + len(rms))))
    return intervals
