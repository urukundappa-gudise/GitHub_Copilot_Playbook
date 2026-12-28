import importlib.util
import json
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location(
    "build_usage_dashboard",
    Path(__file__).resolve().parents[3] / "scripts" / "build_usage_dashboard.py",
)
dashboard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dashboard)


def _usage(path: Path, title: str = "Phase 1") -> Path:
    path.write_text(
        json.dumps(
            {
                "timestamp": "2026-11-04T10:00:00Z",
                "model": "gpt-test",
                "feature": "chat",
                "requestType": "chat",
                "promptTokens": 10,
                "outputTokens": 5,
                "chatId": "chat-1",
                "conversationTitle": title,
                "sourceLog": "C:\\Users\\someone\\copilot.log",
            }
        )
        + "\n",
        encoding="utf-8",
    )
    return path


def test_script_writes_self_contained_dashboard(tmp_path: Path) -> None:
    output = tmp_path / "dashboard.html"

    assert dashboard.main(["--input", str(_usage(tmp_path / "usage.jsonl")), "--output", str(output)]) == 0

    content = output.read_text(encoding="utf-8")
    assert content.startswith("<!doctype html>")
    assert "gpt-test" in content
    assert "copilot.log" not in content
    assert "<script src=" not in content and "<link" not in content


def test_embedded_data_cannot_break_out_of_script_tag(tmp_path: Path) -> None:
    output = tmp_path / "dashboard.html"
    hostile = "</script><script>alert(1)</script>"

    dashboard.main(["--input", str(_usage(tmp_path / "usage.jsonl", hostile)), "--output", str(output)])

    content = output.read_text(encoding="utf-8")
    assert hostile not in content
    assert content.count("</script>") == 2


def test_offline_dashboard_excludes_first_message_titles(tmp_path: Path) -> None:
    path = _usage(tmp_path / "usage.jsonl", "record prompt excerpt")
    record = json.loads(path.read_text(encoding="utf-8"))
    record["conversationTitleSource"] = "firstUserMessage"
    path.write_text(json.dumps(record), encoding="utf-8")
    (tmp_path / "usage_metadata.json").write_text(json.dumps({"chats": [{
        "chatId": "chat-1", "title": "metadata prompt excerpt", "titleSource": "firstUserMessage",
    }]}), encoding="utf-8")
    output = tmp_path / "dashboard.html"

    dashboard.main(["--input", str(path), "--output", str(output)])

    content = output.read_text(encoding="utf-8")
    assert "prompt excerpt" not in content
    assert '"chat_title": "chat-1"' in content
    assert '"title": "chat-1"' in content


def test_missing_input_fails(tmp_path: Path) -> None:
    with pytest.raises(SystemExit):
        dashboard.main(["--input", str(tmp_path / "missing.jsonl"), "--output", str(tmp_path / "x.html")])
