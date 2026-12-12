"""SQLite persistence (WAL mode) for videos, clips, jobs, exports, edits."""
import json
import sqlite3
import threading
from datetime import datetime, timezone
from typing import Any

from ..config import DB_PATH

_local = threading.local()


def _conn() -> sqlite3.Connection:
    """Thread-local connection so concurrent workers never share handles."""
    conn = getattr(_local, "conn", None)
    if conn is None:
        conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        _local.conn = conn
    return conn


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def init_db() -> None:
    conn = _conn()
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS videos (
            id TEXT PRIMARY KEY,
            filename TEXT NOT NULL,
            orig_name TEXT,
            path TEXT NOT NULL,
            duration REAL DEFAULT 0,
            width INTEGER DEFAULT 0,
            height INTEGER DEFAULT 0,
            fps REAL DEFAULT 0,
            has_audio INTEGER DEFAULT 0,
            size_bytes INTEGER DEFAULT 0,
            thumb TEXT,
            status TEXT DEFAULT 'ready',
            created_at TEXT
        );
        CREATE TABLE IF NOT EXISTS transcripts (
            video_id TEXT PRIMARY KEY,
            segments TEXT,          -- JSON [{start,end,text}]
            rms TEXT,               -- JSON [{t,v}] 1s buckets
            mode TEXT               -- whisper | rms
        );
        CREATE TABLE IF NOT EXISTS scenes (
            video_id TEXT PRIMARY KEY,
            cuts TEXT               -- JSON [t1, t2, ...]
        );
        CREATE TABLE IF NOT EXISTS beats (
            video_id TEXT PRIMARY KEY,
            beats TEXT,             -- JSON [t1, t2, ...]
            bpm REAL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS transcript_words (
            video_id TEXT PRIMARY KEY,
            words TEXT              -- JSON [{word,start,end}]
        );
        CREATE TABLE IF NOT EXISTS clips (
            id TEXT PRIMARY KEY,
            video_id TEXT NOT NULL,
            title TEXT, highlight_reason TEXT, suggested_platform TEXT,
            start REAL, end REAL, duration REAL, score REAL,
            analysis_mode TEXT, thumb TEXT, path TEXT,
            target_duration INTEGER,
            created_at TEXT,
            FOREIGN KEY(video_id) REFERENCES videos(id)
        );
        CREATE TABLE IF NOT EXISTS jobs (
            id TEXT PRIMARY KEY,
            kind TEXT, video_id TEXT,
            status TEXT DEFAULT 'queued',
            progress INTEGER DEFAULT 0,
            stage TEXT, message TEXT,
            created_at TEXT, updated_at TEXT
        );
        CREATE TABLE IF NOT EXISTS exports (
            id TEXT PRIMARY KEY,
            video_id TEXT, state TEXT, path TEXT,
            status TEXT DEFAULT 'queued', progress INTEGER DEFAULT 0,
            message TEXT, created_at TEXT, updated_at TEXT
        );
        CREATE TABLE IF NOT EXISTS edits (
            video_id TEXT PRIMARY KEY,
            state TEXT, updated_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_clips_video ON clips(video_id);
        CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
        """
    )
    conn.commit()


# ---------- generic helpers -------------------------------------------------
_col_cache: dict[str, set[str]] = {}


def _columns(table: str) -> set[str]:
    if table not in _col_cache:
        rows = _conn().execute(f"PRAGMA table_info({table})").fetchall()
        _col_cache[table] = {r["name"] for r in rows}
    return _col_cache[table]


def insert(table: str, row: dict[str, Any]) -> None:
    row = dict(row)
    cols = _columns(table)
    if "created_at" in cols:
        row.setdefault("created_at", now())
    if "updated_at" in cols:
        row.setdefault("updated_at", now())
    row = {k: v for k, v in row.items() if k in cols}
    cols = ", ".join(row.keys())
    marks = ", ".join("?" for _ in row)
    conn = _conn()
    conn.execute(f"INSERT OR REPLACE INTO {table} ({cols}) VALUES ({marks})", list(row.values()))
    conn.commit()


def update(table: str, key_col: str, key: Any, **fields: Any) -> None:
    if "updated_at" in _columns(table):
        fields["updated_at"] = now()
    fields = {k: v for k, v in fields.items() if k in _columns(table)}
    sets = ", ".join(f"{k}=?" for k in fields)
    conn = _conn()
    conn.execute(f"UPDATE {table} SET {sets} WHERE {key_col}=?", [*fields.values(), key])
    conn.commit()


def get(table: str, key_col: str, key: Any) -> dict[str, Any] | None:
    cur = _conn().execute(f"SELECT * FROM {table} WHERE {key_col}=?", (key,))
    row = cur.fetchone()
    return dict(row) if row else None


def query(sql: str, args: tuple = ()) -> list[dict[str, Any]]:
    return [dict(r) for r in _conn().execute(sql, args).fetchall()]


def count(table: str) -> int:
    return _conn().execute(f"SELECT COUNT(*) c FROM {table}").fetchone()["c"]


def save_json(table: str, key_col: str, key: Any, payload: Any, **extra: Any) -> None:
    insert(table, {key_col: key, "state" if table == "edits" else "segments": json.dumps(payload), **extra})


def load_json(table: str, key_col: str, key: Any, col: str) -> Any | None:
    row = get(table, key_col, key)
    if not row or row.get(col) is None:
        return None
    return json.loads(row[col])
