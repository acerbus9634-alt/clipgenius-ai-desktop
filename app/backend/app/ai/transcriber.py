"""Steps 3-4: audio extraction (16kHz mono WAV) + speech-to-text.

Preference order:
  1. faster-whisper (int8 CPU) -> word/segment timestamps
  2. RMS energy envelope (1s buckets) if Whisper unavailable/silent/fails
Results are cached in SQLite by video_id so re-generation never re-runs Whisper.
"""
import json
import subprocess
import wave
from pathlib import Path

import numpy as np

from ..config import FFMPEG_BIN, WHISPER_MODEL_SIZE, UPLOADS_DIR
from ..models import db

_model = None
_model_tried = False


def _patch_pyav_compat() -> None:
    """PyAV 19 removed av.open(..., metadata_errors=...) but faster-whisper still passes it.
    Wrap av.open to silently drop the kwarg (behavior otherwise identical)."""
    try:
        import av
        if getattr(av, "_clipgenius_patched", False):
            return
        _orig_open = av.open

        def _open(*args, **kwargs):
            kwargs.pop("metadata_errors", None)
            return _orig_open(*args, **kwargs)

        av.open = _open
        av._clipgenius_patched = True
    except Exception:  # noqa: BLE001 - av may be absent entirely
        pass


def extract_wav(video_id: str, src: Path) -> Path | None:
    """Mono 16kHz WAV for transcription. Returns None if no audio stream."""
    if not FFMPEG_BIN:
        return None
    out = UPLOADS_DIR / f"{video_id}.wav"
    cmd = [FFMPEG_BIN, "-y", "-i", str(src), "-vn", "-ac", "1", "-ar", "16000", "-f", "wav", str(out)]
    r = subprocess.run(cmd, capture_output=True, timeout=600)
    if r.returncode != 0 or not out.exists() or out.stat().st_size < 1024:
        out.unlink(missing_ok=True)
        return None
    return out


def _get_model():
    """Lazy-load faster-whisper once; None means unavailable."""
    global _model, _model_tried
    if _model_tried:
        return _model
    _model_tried = True
    try:
        _patch_pyav_compat()
        from faster_whisper import WhisperModel
        _model = WhisperModel(WHISPER_MODEL_SIZE, device="cpu", compute_type="int8",
                              download_root=str(UPLOADS_DIR / "whisper_models"))
    except Exception as e:  # noqa: BLE001 - any import/download failure -> fallback
        print(f"[transcriber] Whisper unavailable ({e}); using RMS fallback")
        _model = None
    return _model


def transcribe_whisper(wav: Path) -> list[dict] | None:
    model = _get_model()
    if model is None:
        return None
    try:
        segments, _info = model.transcribe(str(wav), vad_filter=True, beam_size=1)
        out = [{"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip()}
               for s in segments if s.text.strip()]
        return out or None
    except Exception as e:  # noqa: BLE001
        print(f"[transcriber] Whisper failed ({e}); using RMS fallback")
        return None


def transcribe_words(wav: Path) -> list[dict] | None:
    """Word-level timestamps for transcript-based editing. None = unavailable."""
    model = _get_model()
    if model is None:
        return None
    try:
        segments, _info = model.transcribe(str(wav), vad_filter=True, beam_size=1,
                                           word_timestamps=True)
        words = [{"word": w.word.strip(), "start": round(w.start, 2),
                  "end": round(w.end, 2)}
                 for s in segments for w in (s.words or [])
                 if w.word and w.word.strip()]
        return words or None
    except Exception as e:  # noqa: BLE001
        print(f"[transcriber] word timestamps failed ({e})")
        return None


def get_words(video_id: str, src: Path, has_audio: bool) -> list[dict]:
    """Cached word list for the transcript panel. Never raises."""
    row = db.get("transcript_words", "video_id", video_id)
    if row is not None:
        return json.loads(row["words"] or "[]")
    words: list[dict] = []
    if has_audio and FFMPEG_BIN:
        wav = extract_wav(video_id, src)
        if wav:
            words = transcribe_words(wav) or []
            wav.unlink(missing_ok=True)
    db.insert("transcript_words", {"video_id": video_id,
                                   "words": json.dumps(words)})
    return words


def rms_envelope(wav: Path) -> list[dict]:
    """1-second RMS energy buckets: [{'t': sec, 'v': 0..1}]"""
    with wave.open(str(wav), "rb") as w:
        rate, n = w.getframerate(), w.getnframes()
        data = np.frombuffer(w.readframes(n), dtype=np.int16).astype(np.float32)
    if data.size == 0:
        return []
    bucket = max(rate, 1)
    n_buckets = int(np.ceil(data.size / bucket))
    peak = np.abs(data).max() or 1.0
    env = []
    for i in range(n_buckets):
        chunk = data[i * bucket:(i + 1) * bucket]
        env.append({"t": float(i), "v": round(float(np.sqrt((chunk ** 2).mean())) / float(peak), 4)})
    return env


def get_transcript(video_id: str) -> dict | None:
    """Cached: {'segments': [...], 'rms': [...], 'mode': 'whisper'|'rms'}"""
    row = db.get("transcripts", "video_id", video_id)
    if row:
        return {"segments": json.loads(row["segments"] or "[]"),
                "rms": json.loads(row["rms"] or "[]"),
                "mode": row["mode"]}
    return None


def analyze_audio(video_id: str, src: Path, has_audio: bool) -> dict:
    """Full Steps 3-4. Cached. Never raises — silent videos get rms=None/[] gracefully."""
    cached = get_transcript(video_id)
    if cached:
        return cached

    segments: list[dict] | None = None
    rms: list[dict] = []
    mode = "rms"

    if has_audio:
        wav = extract_wav(video_id, src)
        if wav:
            segments = transcribe_whisper(wav)
            if segments:
                mode = "whisper"
            rms = rms_envelope(wav)
            wav.unlink(missing_ok=True)  # keep disk small
        if not segments:
            # Speech detected? If RMS is near-flat, transcript stays empty.
            segments = []

    db.insert("transcripts", {
        "video_id": video_id,
        "segments": json.dumps(segments or []),
        "rms": json.dumps(rms),
        "mode": mode,
    })
    return {"segments": segments or [], "rms": rms, "mode": mode}
