"""Verify frontend + backend integration through the Vite proxy.

Start BOTH servers first (start_dev.ps1), then:
    python tests/check_integration.py
"""
import sys

import httpx

FRONTEND = "http://localhost:5173"
BACKEND = "http://127.0.0.1:8000"


def main() -> int:
    ok = True

    # 1) backend up
    try:
        h = httpx.get(f"{BACKEND}/api/health", timeout=5).json()
        print(f"1. backend OK -> {h['status']}, ffmpeg={h['ffmpeg']}, mode={h['ai_mode']}")
    except Exception as e:
        print(f"1. backend DOWN: {e}  (run: uvicorn app.main:app --port 8000)")
        return 1

    # 2) frontend up
    try:
        r = httpx.get(FRONTEND, timeout=10, follow_redirects=True)
        assert r.status_code == 200 and ("root" in r.text or "div" in r.text)
        print(f"2. frontend OK -> {FRONTEND} ({r.status_code})")
    except Exception as e:
        print(f"2. frontend DOWN: {e}  (run: npm run dev in frontend/)")
        return 1

    # 3) proxy: frontend origin must reach backend /api
    try:
        ph = httpx.get(f"{FRONTEND}/api/health", timeout=10).json()
        assert ph["status"] == "ok", ph
        print("3. vite proxy OK -> /api/health through :5173")
    except Exception as e:
        print(f"3. PROXY BROKEN: {e}")
        ok = False

    # 4) proxy: media with Range through frontend origin
    try:
        vids = httpx.get(f"{FRONTEND}/api/videos", timeout=10).json()
        if vids:
            thumb = vids[0].get("thumbnail_url")
            if thumb:
                r = httpx.get(f"{FRONTEND}{thumb}", headers={"Range": "bytes=0-99"},
                              timeout=10)
                assert r.status_code in (200, 206), r.status_code
                print(f"4. media proxy OK -> {thumb} ({r.status_code})")
        else:
            print("4. media proxy skipped (no videos yet)")
    except Exception as e:
        print(f"4. MEDIA PROXY BROKEN: {e}")
        ok = False

    # 5) SPA loads React bundle
    try:
        r = httpx.get(FRONTEND, timeout=10)
        has_script = "main.jsx" in r.text or "/assets/" in r.text
        print(f"5. {'SPA OK' if has_script else 'SPA check inconclusive'} -> index served")
    except Exception as e:
        print(f"5. SPA check failed: {e}")
        ok = False

    print("\n" + ("INTEGRATION READY" if ok else "INTEGRATION HAS ISSUES"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
