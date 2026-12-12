"""Run every dry-run step in order and print a summary. Usage:
    python backend/tests/run_all.py
"""
import pathlib
import subprocess
import sys
import time

HERE = pathlib.Path(__file__).parent
STEPS = [
    "dryrun_step1_db.py",
    "dryrun_step2_metadata.py",
    "dryrun_step3_transcriber.py",
    "dryrun_step4_scene.py",
    "dryrun_step5_analyzers.py",
    "dryrun_step6_clipper.py",
    "dryrun_step7_renderer.py",
    "dryrun_step8_api.py",
    "dryrun_step9_multiclip.py",
    "dryrun_step10_edgecases.py",
    "dryrun_step11_gemini_mock.py",
]

def main() -> int:
    results = []
    for step in STEPS:
        t0 = time.time()
        print(f"\n{'=' * 60}\n>>> {step}", flush=True)
        r = subprocess.run([sys.executable, str(HERE / step)])
        results.append((step, r.returncode, time.time() - t0))

    print(f"\n{'=' * 60}\nSUMMARY")
    failed = 0
    for step, code, secs in results:
        mark = "PASS" if code == 0 else f"FAIL({code})"
        if code:
            failed += 1
        print(f"  [{mark}] {step:<34} {secs:6.1f}s")
    print(f"\n{len(results) - failed}/{len(results)} steps passed")
    return 1 if failed else 0

if __name__ == "__main__":
    raise SystemExit(main())
