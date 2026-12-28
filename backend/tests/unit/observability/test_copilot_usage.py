import json
from pathlib import Path

from aimplify_intake.observability.copilot_usage import (
    load_usage_summary,
    read_chat_titles,
    summarize_usage,
)


def _record(**overrides):
    record = {
        "timestamp": "2026-11-04 11:36:17.946",
        "model": "model-a",
        "feature": "panel/editAgent",
        "requestType": "chat",
        "durationMs": 1000,
        "promptTokens": 1000,
        "freshInputTokens": 200,
        "cacheTokens": 800,
        "outputTokens": 50,
        "costUsd": 0.01,
        "aiCredits": 1.0,
        "costKind": "estimated",
        "sourceLog": "C:\\Users\\someone\\AppData\\Copilot Chat.log",
        "firstUserMessage": "secret prompt text",
    }
    record.update(overrides)
    return record


def _write(path: Path, lines: list[str]) -> Path:
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def test_totals_and_breakdowns_aggregate_tokens_cost_and_latency() -> None:
    summary = summarize_usage(
        [
            _record(),
            _record(model="model-b", durationMs=3000, costUsd=0.03, aiCredits=3.0,
                    timestamp="2026-11-04T12:10:00Z"),
            _record(model="model-b", feature="title", requestType="utility", durationMs=0,
                    promptTokens=100, freshInputTokens=100, cacheTokens=0, outputTokens=5,
                    costUsd=None, aiCredits=None, timestamp="2026-11-04T12:20:00Z"),
        ]
    )

    totals = summary["totals"]
    assert totals["requests"] == 3
    assert totals["prompt_tokens"] == 2100
    assert totals["output_tokens"] == 105
    assert totals["total_tokens"] == 2205
    assert totals["cost_usd"] == 0.04
    assert totals["ai_credits"] == 4.0
    assert totals["avg_duration_ms"] == 2000.0
    assert totals["cache_hit_rate"] == round(1600 / 2100, 4)

    assert [group["key"] for group in summary["by_model"]] == ["model-b", "model-a"]
    model_b = next(group for group in summary["by_model"] if group["key"] == "model-b")
    assert model_b["requests"] == 2
    assert model_b["cost_usd"] == 0.03
    assert {group["key"] for group in summary["by_request_type"]} == {"chat", "utility"}
    assert [entry["hour"] for entry in summary["timeline"]] == [
        "2026-11-04T11:00",
        "2026-11-04T12:00",
    ]
    assert summary["period"]["start"].startswith("2026-11-04T11:36")
    assert summary["recent_requests"][0]["timestamp"].startswith("2026-11-04T12:20")


def test_summary_never_exposes_source_paths_or_prompt_text() -> None:
    summary = summarize_usage([_record(chatId="chat-1", conversationTitle="Phase 3")])
    serialized = json.dumps(summary)

    assert "sourceLog" not in serialized
    assert "AppData" not in serialized
    assert "secret prompt text" not in serialized
    assert summary["by_chat"][0]["title"] == "Phase 3"


def test_first_message_titles_are_replaced_with_opaque_chat_labels(tmp_path: Path) -> None:
    path = _write(
        tmp_path / "usage.jsonl",
        [json.dumps(_record(
            chatId="chat-sensitive-123",
            conversationTitle="private prompt excerpt",
            conversationTitleSource="firstUserMessage",
        ))],
    )
    (tmp_path / "usage_metadata.json").write_text(
        json.dumps({"chats": [{
            "chatId": "chat-sensitive-123",
            "title": "another private prompt",
            "titleSource": "firstUserMessage",
        }]}),
        encoding="utf-8",
    )

    summary = load_usage_summary(path)
    serialized = json.dumps(summary)

    assert "private prompt" not in serialized
    assert summary["by_chat"][0]["title"] == "Chat chatsens"
    assert summary["recent_requests"][0]["chat_title"] == "Chat chatsens"


def test_timestamps_are_normalized_to_utc_before_sorting_and_buckets() -> None:
    summary = summarize_usage([
        _record(timestamp="2026-11-04T14:30:00+02:00"),
        _record(timestamp="2026-11-04T11:30:00Z"),
        _record(timestamp="2026-11-04T10:30:00"),
    ])

    assert summary["period"]["start"].startswith("2026-11-04T10:30:00+00:00")
    assert summary["period"]["end"].startswith("2026-11-04T12:30:00+00:00")
    assert [entry["hour"] for entry in summary["timeline"]] == [
        "2026-11-04T10:00",
        "2026-11-04T11:00",
        "2026-11-04T12:00",
    ]


def test_invalid_lines_and_metrics_are_ignored(tmp_path: Path) -> None:
    path = _write(
        tmp_path / "usage.jsonl",
        [
            json.dumps(_record()),
            "{not json",
            "[1, 2]",
            "",
            json.dumps(_record(promptTokens=-5, outputTokens=True, costUsd=float("nan"))),
        ],
    )

    summary = load_usage_summary(path)

    assert summary["available"] is True
    assert summary["record_count"] == 2
    assert summary["invalid_line_count"] == 2
    assert summary["totals"]["prompt_tokens"] == 1000
    assert summary["totals"]["output_tokens"] == 50


def test_chat_titles_come_from_metadata_and_are_truncated(tmp_path: Path) -> None:
    path = _write(tmp_path / "usage.jsonl", [json.dumps(_record(chatId="chat-1"))])
    (tmp_path / "usage_metadata.json").write_text(
        json.dumps({"chats": [{"chatId": "chat-1", "title": "x" * 200}]}), encoding="utf-8"
    )

    summary = load_usage_summary(path)

    assert read_chat_titles(tmp_path / "usage_metadata.json")["chat-1"].endswith("…")
    assert len(summary["by_chat"][0]["title"]) == 80


def test_missing_file_reports_unavailable(tmp_path: Path) -> None:
    summary = load_usage_summary(tmp_path / "missing.jsonl")

    assert summary["available"] is False
    assert summary["record_count"] == 0
    assert summary["by_model"] == []


def test_recent_requests_are_limited_and_newest_first() -> None:
    records = [_record(timestamp=f"2026-11-04T10:{minute:02d}:00Z") for minute in range(5)]

    recent = summarize_usage(records, recent_limit=2)["recent_requests"]

    assert [row["timestamp"][:16] for row in recent] == ["2026-11-04T10:04", "2026-11-04T10:03"]
    assert isinstance(recent[0]["prompt_tokens"], int)
