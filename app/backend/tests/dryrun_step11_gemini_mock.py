"""Gemini analyzer path test with a MOCKED API response (no key required).

Verifies: prompt building, JSON-schema response parsing, markdown fence
stripping, timestamp clamping, and error->fallback behavior.
"""
import sys, pathlib, json
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))
from unittest.mock import patch, MagicMock

from app.ai import gemini_analyzer as G
from app.config import GEMINI_API_KEY

SEGS = [
    {"start": 0.0, "end": 4.0, "text": "Why do most startups fail?"},
    {"start": 4.5, "end": 9.0, "text": "Here is the secret nobody tells you."},
    {"start": 9.5, "end": 14.0, "text": "How do you fix it in one week?"},
]
CUTS = [4.2, 9.2]


def mock_response(payload: dict, status=200) -> MagicMock:
    r = MagicMock()
    r.status_code = status
    r.raise_for_status = MagicMock()
    r.json.return_value = {
        "candidates": [{"content": {"parts": [{"text": json.dumps(payload)}]}}]
    }
    return r


def main() -> int:
    # ensure the module thinks a key exists
    with patch.object(G, "GEMINI_API_KEY", "test-key-123"):
        assert G.available()

        payload = {"clips": [
            {"start_time": 0.5, "end_time": 15.0, "title": "Why startups fail",
             "description": "hook", "highlight_reason": "question hook",
             "suggested_platform": "TikTok", "engagement_score": 0.95},
            {"start_time": 9.4, "end_time": 24.0, "title": "Fix it in a week",
             "description": "how-to", "highlight_reason": "actionable advice",
             "suggested_platform": "YouTube Shorts", "engagement_score": 0.8},
            # out-of-range junk that must be clamped/dropped
            {"start_time": 999.0, "end_time": 1200.0, "title": "junk",
             "description": "", "highlight_reason": "",
             "suggested_platform": "TikTok", "engagement_score": 0.99},
        ]}
        with patch.object(G.httpx, "post", return_value=mock_response(payload)) as mp:
            clips = G.analyze(duration=20.0, segments=SEGS, cuts=CUTS,
                              target_duration=15, top_k=3)
            # request shape
            assert mp.call_count == 1
            args, kwargs = mp.call_args
            assert "key" in kwargs["params"]
            body = kwargs["json"]
            assert body["generationConfig"]["response_mime_type"] == "application/json"
            assert body["generationConfig"]["response_schema"] == G.JSON_SCHEMA
            prompt_text = body["contents"][0]["parts"][0]["text"]
            parsed_prompt = json.loads(prompt_text)
            assert parsed_prompt["video_duration_seconds"] == 20.0
            assert parsed_prompt["requested_clip_duration_seconds"] == 15
            assert parsed_prompt["scene_cut_timestamps"] == CUTS
            print("1. request shape OK (schema, key, prompt payload)")

        # video is 20s: clip 1 (0.5-15) stays; clip 2 (9.4-24) clamps to 5-20;
        # clip 3 (999-1200) collapses to an empty window -> dropped
        assert len(clips) == 2, clips
        assert clips[0]["end"] <= 20.0 and clips[1]["end"] <= 20.0
        assert all(c["start"] < c["end"] for c in clips)
        assert clips[0]["engagement_score"] >= clips[1]["engagement_score"]
        print(f"2. clamp OK -> {len(clips)} valid clips, all inside 0..20s")

        # markdown fence stripping
        fenced = mock_response  # reuse helper shape
        r = MagicMock()
        r.raise_for_status = MagicMock()
        r.json.return_value = {"candidates": [{"content": {"parts": [
            {"text": "```json\n" + json.dumps({"clips": [
                {"start_time": 1.0, "end_time": 10.0, "title": "T", "description": "d",
                 "highlight_reason": "r", "suggested_platform": "TikTok",
                 "engagement_score": 0.5}]}) + "\n```"}]}}]}
        with patch.object(G.httpx, "post", return_value=r):
            clips = G.analyze(14.0, SEGS, CUTS, 15, 1)
            assert len(clips) == 1
        print("3. markdown fence stripping OK")

        # API failure -> raises (caller falls back to heuristic)
        r2 = MagicMock()
        r2.raise_for_status.side_effect = RuntimeError("HTTP 500")
        with patch.object(G.httpx, "post", return_value=r2):
            try:
                G.analyze(14.0, SEGS, CUTS, 15, 3)
                raise SystemExit("FAIL: should have raised")
            except Exception as e:
                print(f"4. API failure surfaces OK -> {type(e).__name__}")

        # empty candidates -> raises
        r3 = MagicMock()
        r3.raise_for_status = MagicMock()
        r3.json.return_value = {"candidates": [{"content": {"parts": [
            {"text": json.dumps({"clips": []})}]}}]}
        with patch.object(G.httpx, "post", return_value=r3):
            try:
                G.analyze(14.0, SEGS, CUTS, 15, 3)
                raise SystemExit("FAIL: should have raised on empty clips")
            except RuntimeError as e:
                print(f"5. empty result raises OK -> {e}")

    # no key -> unavailable
    with patch.object(G, "GEMINI_API_KEY", ""):
        assert not G.available()
        print("6. no-key -> available()=False OK")

    print("GEMINI PATH OK (mocked)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
