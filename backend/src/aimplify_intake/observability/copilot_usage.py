"""Aggregate GitHub Copilot usage telemetry (`.copilot/usage.jsonl`) for dashboards.

Only aggregate metrics and non-sensitive request attributes are exposed. Source log
paths, prompt text and raw provider payloads are never copied into a summary.
"""

from __future__ import annotations

import json
import math
import os
from collections import defaultdict
from collections.abc import Iterable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

DEFAULT_USAGE_PATH = Path(__file__).resolve().parents[4] / ".copilot" / "usage.jsonl"
METADATA_FILENAME = "usage_metadata.json"
MAX_TITLE_LENGTH = 80
DEFAULT_RECENT_LIMIT = 250
TOKEN_FIELDS = ("prompt_tokens", "fresh_input_tokens", "cache_tokens", "output_tokens")


def resolve_usage_path(path: Path | str | None = None) -> Path:
    if path is not None:
        return Path(path)
    return Path(os.getenv("COPILOT_USAGE_PATH") or DEFAULT_USAGE_PATH)


def read_usage_records(path: Path) -> tuple[list[dict[str, Any]], int]:
    """Return valid JSON object records and the number of skipped lines."""
    records: list[dict[str, Any]] = []
    invalid = 0
    with path.open(encoding="utf-8-sig") as stream:
        for line in stream:
            if not line.strip():
                continue
            try:
                record = json.loads(line)
            except json.JSONDecodeError:
                invalid += 1
                continue
            if isinstance(record, dict):
                records.append(record)
            else:
                invalid += 1
    return records, invalid


def read_chat_titles(path: Path) -> dict[str, str]:
    try:
        metadata = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError):
        return {}
    chats = metadata.get("chats") if isinstance(metadata, dict) else None
    titles: dict[str, str] = {}
    for chat in chats if isinstance(chats, list) else []:
        if isinstance(chat, dict) and isinstance(chat.get("chatId"), str):
            if chat.get("titleSource") == "firstUserMessage":
                continue
            title = chat.get("title")
            if isinstance(title, str) and title.strip():
                titles[chat["chatId"]] = _truncate(title)
    return titles


def _truncate(value: str) -> str:
    value = " ".join(value.split())
    return value if len(value) <= MAX_TITLE_LENGTH else value[: MAX_TITLE_LENGTH - 1] + "…"


def _number(value: object) -> float:
    if (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
        and value >= 0
    ):
        return float(value)
    return 0.0


def _label(value: object, fallback: str = "unknown") -> str:
    return value.strip() if isinstance(value, str) and value.strip() else fallback


def _timestamp(value: object) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=UTC)
        return parsed.astimezone(UTC)
    except ValueError:
        return None


def _opaque_chat_label(chat_id: str) -> str:
    suffix = chat_id.strip().replace("-", "")[:8]
    return f"Chat {suffix}" if suffix else "Chat"


def _percentile(values: list[float], fraction: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    index = min(len(ordered) - 1, max(0, math.ceil(fraction * len(ordered)) - 1))
    return ordered[index]


class _Bucket:
    def __init__(self) -> None:
        self.requests = 0
        self.prompt_tokens = 0.0
        self.fresh_input_tokens = 0.0
        self.cache_tokens = 0.0
        self.output_tokens = 0.0
        self.cost_usd = 0.0
        self.ai_credits = 0.0
        self.durations: list[float] = []

    def add(self, row: dict[str, Any]) -> None:
        self.requests += 1
        self.prompt_tokens += row["prompt_tokens"]
        self.fresh_input_tokens += row["fresh_input_tokens"]
        self.cache_tokens += row["cache_tokens"]
        self.output_tokens += row["output_tokens"]
        self.cost_usd += row["cost_usd"]
        self.ai_credits += row["ai_credits"]
        if row["duration_ms"] > 0:
            self.durations.append(row["duration_ms"])

    def as_dict(self) -> dict[str, Any]:
        total_tokens = self.prompt_tokens + self.output_tokens
        return {
            "requests": self.requests,
            "prompt_tokens": int(self.prompt_tokens),
            "fresh_input_tokens": int(self.fresh_input_tokens),
            "cache_tokens": int(self.cache_tokens),
            "output_tokens": int(self.output_tokens),
            "total_tokens": int(total_tokens),
            "cost_usd": round(self.cost_usd, 6),
            "ai_credits": round(self.ai_credits, 4),
            "cache_hit_rate": round(self.cache_tokens / self.prompt_tokens, 4)
            if self.prompt_tokens
            else 0.0,
            "avg_duration_ms": round(sum(self.durations) / len(self.durations), 1)
            if self.durations
            else 0.0,
            "p95_duration_ms": round(_percentile(self.durations, 0.95), 1),
        }


def _normalize(record: dict[str, Any], chat_titles: dict[str, str]) -> dict[str, Any]:
    when = _timestamp(record.get("timestamp"))
    chat_id = record.get("chatId") if isinstance(record.get("chatId"), str) else None
    title = chat_titles.get(chat_id or "")
    if (
        title is None
        and record.get("conversationTitleSource") != "firstUserMessage"
        and isinstance(record.get("conversationTitle"), str)
    ):
        title = _truncate(record["conversationTitle"]) or None
    if title is None and chat_id:
        title = _opaque_chat_label(chat_id)
    return {
        "timestamp": when.isoformat() if when else None,
        "hour": when.strftime("%Y-%m-%dT%H:00") if when else None,
        "model": _label(record.get("model")),
        "feature": _label(record.get("feature")),
        "request_type": _label(record.get("requestType")),
        "chat_id": chat_id,
        "chat_title": title,
        "prompt_tokens": _number(record.get("promptTokens")),
        "fresh_input_tokens": _number(record.get("freshInputTokens")),
        "cache_tokens": _number(record.get("cacheTokens")),
        "output_tokens": _number(record.get("outputTokens")),
        "cost_usd": _number(record.get("costUsd")),
        "ai_credits": _number(record.get("aiCredits")),
        "duration_ms": _number(record.get("durationMs")),
        "tool_call_count": int(_number(record.get("toolCallCount"))),
        "cost_kind": _label(record.get("costKind")),
    }


def _grouped(rows: Iterable[dict[str, Any]], key: str) -> list[dict[str, Any]]:
    buckets: dict[str, _Bucket] = defaultdict(_Bucket)
    for row in rows:
        buckets[row[key]].add(row)
    groups = [{"key": name, **bucket.as_dict()} for name, bucket in buckets.items()]
    return sorted(groups, key=lambda group: (-group["total_tokens"], group["key"]))


def summarize_usage(
    records: Iterable[dict[str, Any]],
    chat_titles: dict[str, str] | None = None,
    *,
    invalid_line_count: int = 0,
    recent_limit: int = DEFAULT_RECENT_LIMIT,
) -> dict[str, Any]:
    titles = chat_titles or {}
    rows = [_normalize(record, titles) for record in records]
    totals = _Bucket()
    for row in rows:
        totals.add(row)
    timed = sorted((row for row in rows if row["timestamp"]), key=lambda row: row["timestamp"])

    chat_rows = [row for row in rows if row["chat_id"]]
    by_chat = _grouped(chat_rows, "chat_id")
    for group in by_chat:
        group["title"] = titles.get(group["key"]) or next(
            (row["chat_title"] for row in chat_rows if row["chat_id"] == group["key"] and row["chat_title"]),
            None,
        )

    timeline_buckets: dict[str, _Bucket] = defaultdict(_Bucket)
    for row in timed:
        timeline_buckets[row["hour"]].add(row)

    recent = [
        {
            key: int(value) if key in TOKEN_FIELDS else value
            for key, value in row.items()
            if key not in {"hour", "chat_id"}
        }
        for row in reversed(timed[-recent_limit:])
    ] if recent_limit > 0 else []

    return {
        "available": True,
        "generated_at": datetime.now(UTC).isoformat(),
        "record_count": len(rows),
        "invalid_line_count": invalid_line_count,
        "period": {
            "start": timed[0]["timestamp"] if timed else None,
            "end": timed[-1]["timestamp"] if timed else None,
        },
        "cost_kinds": sorted({row["cost_kind"] for row in rows}),
        "totals": totals.as_dict(),
        "by_model": _grouped(rows, "model"),
        "by_feature": _grouped(rows, "feature"),
        "by_request_type": _grouped(rows, "request_type"),
        "by_chat": by_chat,
        "timeline": [
            {"hour": hour, **bucket.as_dict()} for hour, bucket in sorted(timeline_buckets.items())
        ],
        "recent_requests": recent,
    }


def empty_summary() -> dict[str, Any]:
    summary = summarize_usage([])
    summary["available"] = False
    return summary


def load_usage_summary(
    path: Path | str | None = None, *, recent_limit: int = DEFAULT_RECENT_LIMIT
) -> dict[str, Any]:
    usage_path = resolve_usage_path(path)
    if not usage_path.is_file():
        return empty_summary()
    records, invalid = read_usage_records(usage_path)
    titles = read_chat_titles(usage_path.with_name(METADATA_FILENAME))
    return summarize_usage(
        records, titles, invalid_line_count=invalid, recent_limit=recent_limit
    )
