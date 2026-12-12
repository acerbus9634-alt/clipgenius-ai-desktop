"""Global configuration & paths for ClipGenius AI backend."""
import os
import shutil
from pathlib import Path

# --- Paths -----------------------------------------------------------------
BASE_DIR = Path(__file__).resolve().parent.parent.parent  # repo root


def _load_dotenv(path: Path) -> None:
    """Tiny .env loader (no dependency). Real env vars always win."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = val


_load_dotenv(BASE_DIR / ".env")

BACKEND_DIR = BASE_DIR / "backend"

# Optional data root — e.g. a mounted persistent disk on Render (DATA_DIR=/data).
# Unset (local dev / free tier) -> everything stays next to the code, unchanged.
_DATA_ROOT = Path(os.environ["DATA_DIR"]) if os.environ.get("DATA_DIR", "").strip() else None

UPLOADS_DIR = (_DATA_ROOT / "uploads") if _DATA_ROOT else BASE_DIR / "uploads"
CLIPS_DIR = (_DATA_ROOT / "clips") if _DATA_ROOT else BASE_DIR / "clips"
EXPORTS_DIR = (_DATA_ROOT / "exports") if _DATA_ROOT else BASE_DIR / "exports"
THUMBS_DIR = (_DATA_ROOT / "thumbs") if _DATA_ROOT else BASE_DIR / "thumbs"
STATIC_DIRS = [UPLOADS_DIR, CLIPS_DIR, EXPORTS_DIR, THUMBS_DIR]

for _d in STATIC_DIRS:
    _d.mkdir(parents=True, exist_ok=True)

DB_PATH = (_DATA_ROOT / "clipgenius.db") if _DATA_ROOT else BACKEND_DIR / "clipgenius.db"

# --- FFmpeg ----------------------------------------------------------------
def _find_binary(name: str) -> str | None:
    """Locate ffmpeg/ffprobe: env override -> PATH -> common install dirs."""
    env = os.environ.get(name.upper() + "_BIN")
    if env and Path(env).exists():
        return env
    found = shutil.which(name)
    if found:
        return found
    candidates = [
        Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "ffmpeg" / "bin" / f"{name}.exe",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft" / "WinGet" / "Packages",
    ]
    for c in candidates:
        if c.is_file():
            return str(c)
        if c.is_dir():  # winget package folder scan
            for p in c.rglob(f"{name}.exe"):
                return str(p)
    return None

FFMPEG_BIN = _find_binary("ffmpeg")
FFPROBE_BIN = _find_binary("ffprobe")

# --- AI ---------------------------------------------------------------------
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-3.8-flash")
WHISPER_MODEL_SIZE = os.environ.get("WHISPER_MODEL", "base")

# --- Server -----------------------------------------------------------------
CORS_ORIGINS = os.environ.get(
    "CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
).split(",")

APP_VERSION = "1.0.0"


def ai_mode() -> str:
    return "gemini" if GEMINI_API_KEY else "fallback"
