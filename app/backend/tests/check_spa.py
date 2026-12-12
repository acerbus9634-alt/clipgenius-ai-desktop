"""Verify FastAPI serves the built React app (Render/Docker single-origin hosting).

Usage:  python backend/tests/check_spa.py [base_url]
Requires the server running and frontend/dist built.
"""
import sys
from pathlib import Path

import httpx

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8010").rstrip("/")
DIST = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"

failures = []


def check(name: str, cond: bool, extra: str = "") -> None:
    print(f"  [{'PASS' if cond else 'FAIL'}] {name}" + (f"  {extra}" if extra else ""))
    if not cond:
        failures.append(name)


def is_html(r: httpx.Response) -> bool:
    return "text/html" in r.headers.get("content-type", "")


print(f"SPA serving checks against {BASE}\n")

# 1) API untouched
r = httpx.get(f"{BASE}/api/health", timeout=10)
check("GET /api/health -> 200 JSON",
      r.status_code == 200 and r.json().get("status") == "ok", f"({r.status_code})")

# 2) root -> React shell
r = httpx.get(f"{BASE}/", timeout=10)
check("GET / -> index.html",
      r.status_code == 200 and is_html(r) and '<div id="root"' in r.text,
      f"({r.status_code}, {r.headers.get('content-type')})")

# 3) SPA deep links (React Router) -> same shell, not 404
for route in ("/upload", "/editor/some-video-id", "/generate/xyz", "/no-such-page"):
    r = httpx.get(f"{BASE}{route}", timeout=10)
    check(f"GET {route} -> index.html (SPA)", r.status_code == 200 and is_html(r),
          f"({r.status_code})")

# 4) real static files served byte-perfect
assets = sorted((DIST / "assets").glob("*.js")) if (DIST / "assets").is_dir() else []
if assets:
    a = assets[0]
    r = httpx.get(f"{BASE}/assets/{a.name}", timeout=10)
    check(f"GET /assets/{a.name[:24]}… -> 200 JS",
          r.status_code == 200 and "javascript" in r.headers.get("content-type", "")
          and len(r.content) == a.stat().st_size, f"({r.status_code})")
else:
    check("frontend/dist/assets present (run npm run build)", False)

for f in ("favicon.svg", "icons.svg"):
    if (DIST / f).is_file():
        r = httpx.get(f"{BASE}/{f}", timeout=10)
        check(f"GET /{f}", r.status_code == 200 and "svg" in r.headers.get("content-type", ""),
              f"({r.status_code})")

# 5) API 404s stay JSON (SPA must NOT swallow them)
r = httpx.get(f"{BASE}/api/does-not-exist", timeout=10)
check("GET /api/nope -> JSON 404",
      r.status_code == 404 and "detail" in r.json(), f"({r.status_code})")

r = httpx.get(f"{BASE}/media/unknownfolder/x.jpg", timeout=10)
check("GET /media/unknown/... -> JSON 404",
      r.status_code == 404 and "detail" in r.json(), f"({r.status_code})")

# 6) path traversal still blocked through the new fallback
r = httpx.get(f"{BASE}/media/uploads/..%2F..%2Fclipgenius.db", timeout=10)
check("traversal via /media blocked", r.status_code in (403, 404), f"({r.status_code})")
r = httpx.get(f"{BASE}/..%2F..%2Fbackend%2Fclipgenius.db", timeout=10)
check("traversal via SPA fallback blocked",
      r.status_code in (403, 404) or r.headers.get("content-type", "").startswith("text/html"),
      f"({r.status_code})")

# 7) POST to unknown route is NOT handled by the SPA (must stay 404/405)
r = httpx.post(f"{BASE}/totally-unknown", json={}, timeout=10)
check("POST /unknown -> not SPA", r.status_code in (404, 405), f"({r.status_code})")

print()
if failures:
    print(f"SPA CHECK FAILED: {len(failures)} problem(s): {failures}")
    sys.exit(1)
print("SPA SERVING OK — frontend + API on one origin")
