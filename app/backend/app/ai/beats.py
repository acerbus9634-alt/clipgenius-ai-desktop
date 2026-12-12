"""Beat / onset detection from audio energy flux (numpy only, no ML deps).

Pipeline: ffmpeg streams the source to 16 kHz mono PCM -> frame-wise RMS
envelope (streamed, ~constant RAM even for hour-long videos) -> positive
energy-flux onset strength -> peaks above an adaptive (mean + k*std)
threshold with a minimum inter-onset gap -> BPM from the median IOI.

Results are cached in SQLite (table `beats`).
"""
import json
import subprocess
from pathlib import Path

import numpy as np

from ..config import FFMPEG_BIN
from ..models import db

RATE = 16000          # decode rate (Hz)
HOP = 512             # envelope frame step (~31.25 fps)
WIN = 1024            # envelope frame size
MIN_IOI = 0.25        # min gap between onsets (s) -> max 240 BPM
BPM_MIN, BPM_MAX = 60.0, 180.0
ABS_FLOOR = 0.02      # envelope must jump by this much — flat signals (steady
                      # tones, silence) produce NO beats instead of noise peaks


def _envelope(src: Path) -> np.ndarray | None:
    """Frame-wise RMS envelope in 0..1, computed while decoding."""
    if not FFMPEG_BIN:
        return None
    cmd = [FFMPEG_BIN, "-v", "error", "-i", str(src), "-vn", "-ac", "1",
           "-ar", str(RATE), "-f", "s16le", "-"]
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    except OSError:
        return None
    parts: list[np.ndarray] = []
    carry = np.zeros(0, dtype=np.float32)
    try:
        while True:
            chunk = proc.stdout.read(RATE * 2)          # ~1 s blocks
            if not chunk:
                break
            x = np.frombuffer(chunk, dtype=np.int16).astype(np.float32) / 32768.0
            x = np.concatenate((carry, x))
            if x.size < WIN:
                carry = x
                continue
            n = 1 + (x.size - WIN) // HOP
            idx = np.arange(WIN)[None, :] + HOP * np.arange(n)[:, None]
            frames = x[idx]
            parts.append(np.sqrt((frames * frames).mean(axis=1)))
            carry = x[HOP * n:]
    finally:
        try:
            proc.stdout.close()
            proc.stderr.close()
            proc.kill()
        except OSError:
            pass
    if not parts:
        return None
    return np.concatenate(parts)


def _estimate_bpm(times: list[float]) -> float:
    if len(times) < 4:
        return 0.0
    ioi = np.diff(np.asarray(times, dtype=np.float64))
    ioi = ioi[(ioi >= MIN_IOI) & (ioi <= 2.0)]
    if ioi.size == 0:
        return 0.0
    bpm = 60.0 / float(np.median(ioi))
    while bpm < BPM_MIN:
        bpm *= 2.0
    while bpm > BPM_MAX:
        bpm /= 2.0
    return round(bpm, 1)


def detect_beats(envelope: np.ndarray | None) -> tuple[list[float], float]:
    """Peaks of the positive energy flux above an adaptive threshold."""
    if envelope is None or envelope.size < 8:
        return [], 0.0
    flux = np.maximum(0.0, np.diff(envelope, prepend=envelope[0]))
    k = 47                                    # ~1.5 s adaptive window
    if flux.size < k:
        k = max(3, (flux.size // 2) * 2 + 1)
    kernel = np.ones(k, dtype=np.float64) / k
    mu = np.convolve(flux, kernel, mode="same")
    var = np.convolve((flux - mu) ** 2, kernel, mode="same")
    thr = np.maximum(mu + 1.2 * np.sqrt(np.maximum(var, 0.0)), ABS_FLOOR)

    times: list[float] = []
    last_t = -1e9
    for i in range(1, flux.size - 1):
        if flux[i] < thr[i]:
            continue
        if not (flux[i] >= flux[i - 1] and flux[i] >= flux[i + 1]):
            continue
        t = i * HOP / RATE
        if t - last_t < MIN_IOI:
            continue
        times.append(round(t, 3))
        last_t = t
    return times, _estimate_bpm(times)


def get_beats(video_id: str, src: Path, has_audio: bool = True) -> dict:
    """Cached: {'beats': [t...], 'bpm': float}. Never raises."""
    row = db.get("beats", "video_id", video_id)
    if row is not None:
        return {"beats": json.loads(row["beats"] or "[]"),
                "bpm": float(row["bpm"] or 0)}
    times: list[float] = []
    bpm = 0.0
    if has_audio and FFMPEG_BIN and src and Path(src).exists():
        env = _envelope(Path(src))
        if env is not None:
            times, bpm = detect_beats(env)
    db.insert("beats", {"video_id": video_id,
                        "beats": json.dumps(times), "bpm": bpm})
    return {"beats": times, "bpm": bpm}
