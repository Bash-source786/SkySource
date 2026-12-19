from fastapi.testclient import TestClient
from app import app

client = TestClient(app, headers={"Authorization": "Bearer test-token-0123456789abcdef0123456789abcdef"})

def test_health():
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["name"] == "SkySource"

def test_default_workspace_and_agent():
    projects = client.get("/api/projects")
    assert projects.status_code == 200
    assert any(p["id"] == "default" for p in projects.json())
    agents = client.get("/api/agents/default")
    assert agents.status_code == 200
    assert len(agents.json()) >= 1

def test_create_workspace_and_specialist_agent():
    project = client.post("/api/projects", json={"name": "Test workspace"})
    assert project.status_code == 200
    pid = project.json()["id"]
    response = client.post("/api/agents", json={
        "project_id": pid,
        "name": "Researcher",
        "instructions": "Research carefully and cite sources."
    })
    assert response.status_code == 200
    assert response.json()["name"] == "Researcher"
    assert len(client.get(f"/api/agents/{pid}").json()) == 2

def test_api_rejects_missing_and_invalid_credentials(monkeypatch):
    response = client.get("/api/projects", headers={"Authorization": ""})
    assert response.status_code == 401

    monkeypatch.setattr("app.ACCESS_TOKEN", "")
    response = client.get("/api/projects", headers={})
    assert response.status_code == 503
    assert "SKYSOURCE_ACCESS_TOKEN" in response.json()["detail"]

    monkeypatch.setattr("app.ACCESS_TOKEN", "too-short")
    response = client.get("/api/projects", headers={"Authorization": "Bearer too-short"})
    assert response.status_code == 503

    # Public health is deliberately available for platform health checks.
    assert client.get("/api/health", headers={}).status_code == 200

def test_websocket_requires_authenticated_subprotocol():
    token = "test-token-0123456789abcdef0123456789abcdef"
    with client.websocket_connect(
        "/ws/default",
        subprotocols=["skysource", "bearer." + token],
    ) as websocket:
        websocket.send_text("ping")

def test_websocket_rejects_invalid_token():
    from fastapi import WebSocketDisconnect
    try:
        with client.websocket_connect(
            "/ws/default",
            subprotocols=["skysource", "bearer.invalid"],
        ):
            assert False, "unauthenticated websocket must be rejected"
    except WebSocketDisconnect as exc:
        assert exc.code == 4401
