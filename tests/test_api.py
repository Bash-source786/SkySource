from fastapi.testclient import TestClient
from app import app

client = TestClient(app)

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
