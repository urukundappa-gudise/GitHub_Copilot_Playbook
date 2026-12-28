import json
from pathlib import Path

from fastapi.testclient import TestClient

from aimplify_intake.api.app import create_app
from aimplify_intake.api.auth import AuthSettings


def _settings(auth_required: bool) -> AuthSettings:
    return AuthSettings(
        tenant_id=None,
        client_id=None,
        client_secret=None,
        redirect_uri=None,
        post_logout_redirect_uri=None,
        auth_required=auth_required,
        app_env="test",
        mock_mode=False,
    )


def _usage_file(tmp_path: Path) -> Path:
    path = tmp_path / "usage.jsonl"
    path.write_text(
        json.dumps(
            {
                "timestamp": "2026-11-04T10:00:00Z",
                "model": "gpt-test",
                "feature": "chat",
                "requestType": "chat",
                "promptTokens": 120,
                "outputTokens": 30,
                "cacheTokens": 20,
                "costUsd": 0.5,
                "aiCredits": 50,
                "durationMs": 900,
                "chatId": "chat-1",
                "conversationTitle": "record prompt excerpt",
                "conversationTitleSource": "firstUserMessage",
                "sourceLog": "/home/someone/private.log",
            }
        )
        + "\n",
        encoding="utf-8",
    )
    return path


def _verify(token: str) -> dict[str, str]:
    if token != "valid-cookie":
        raise ValueError("Invalid session.")
    return {"subject": "verified-employee-oid"}


def test_usage_requires_authentication_when_auth_is_required(tmp_path: Path) -> None:
    app = create_app(
        database_url="sqlite+pysqlite:///:memory:",
        auth_settings=_settings(True),
        identity_verifier=_verify,
        usage_path=_usage_file(tmp_path),
    )
    with TestClient(app) as client:
        missing = client.get("/api/v1/usage")
        client.cookies.set("oidc_session", "forged")
        forged = client.get("/api/v1/usage")

    assert missing.status_code == 401
    assert forged.status_code == 401
    assert missing.json()["error"]["code"] == "UNAUTHENTICATED"
    assert "gpt-test" not in missing.text


def test_authenticated_usage_returns_aggregates_without_raw_paths(tmp_path: Path) -> None:
    (tmp_path / "usage_metadata.json").write_text(json.dumps({"chats": [{
        "chatId": "chat-1", "title": "metadata prompt excerpt", "titleSource": "firstUserMessage",
    }]}), encoding="utf-8")
    app = create_app(
        database_url="sqlite+pysqlite:///:memory:",
        auth_settings=_settings(True),
        identity_verifier=_verify,
        usage_path=_usage_file(tmp_path),
    )
    with TestClient(app) as client:
        client.cookies.set("oidc_session", "valid-cookie")
        response = client.get("/api/v1/usage")

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    assert body["available"] is True
    assert body["totals"]["total_tokens"] == 150
    assert body["by_model"][0]["key"] == "gpt-test"
    assert "private.log" not in response.text
    assert "prompt excerpt" not in response.text
    assert body["by_chat"][0]["title"] == "chat-1"
    assert body["recent_requests"][0]["chat_title"] == "chat-1"


def test_usage_reports_unavailable_when_telemetry_is_missing(tmp_path: Path) -> None:
    app = create_app(
        database_url="sqlite+pysqlite:///:memory:",
        auth_settings=_settings(False),
        usage_path=tmp_path / "absent.jsonl",
    )
    with TestClient(app) as client:
        response = client.get("/api/v1/usage")

    assert response.status_code == 200
    assert response.json()["available"] is False
