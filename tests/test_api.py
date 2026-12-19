import asyncio
import app as app_module
from fastapi.testclient import TestClient
from app import app, db, now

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

def test_agents_have_separate_file_workspaces(monkeypatch):
    project = client.post("/api/projects", json={"name": "Isolation test"}).raise_for_status().json()
    pid = project["id"]
    default_agent = client.get(f"/api/agents/{pid}").raise_for_status().json()[0]["id"]
    specialist = client.post("/api/agents", json={
        "project_id": pid,
        "name": "Builder",
        "instructions": "Build software."
    }).raise_for_status().json()["id"]

    response = client.put(
        f"/api/file/{pid}?agent_id={specialist}",
        json={"path": "only-specialist.txt", "content": "private to this agent"},
    )
    assert response.status_code == 200

    uploaded = client.post(f"/api/upload/{pid}?agent_id={specialist}", files={"file": ("uploaded.txt", b"uploaded content", "text/plain")})
    assert uploaded.status_code == 200
    downloaded = client.get(f"/api/download/{pid}?path=uploaded.txt&agent_id={specialist}")
    assert downloaded.status_code == 200
    assert downloaded.content == b"uploaded content"

    specialist_file = client.get(
        f"/api/file/{pid}?path=only-specialist.txt&agent_id={specialist}"
    )
    assert specialist_file.status_code == 200
    assert specialist_file.json()["content"] == "private to this agent"

    default_file = client.get(
        f"/api/file/{pid}?path=only-specialist.txt&agent_id={default_agent}"
    )
    assert default_file.status_code == 404

    async def approve_command(*args, **kwargs):
        return True
    monkeypatch.setattr(app_module, "wait_for_shell_approval", approve_command)

    terminal = client.post("/api/terminal", json={
        "project_id": pid,
        "agent_id": specialist,
        "command": "pwd",
    })
    assert terminal.status_code == 200
    assert f"/agent-workspaces/{pid}/{specialist}" in terminal.json()["output"]

    with db() as conn:
        conn.execute(
            "INSERT INTO messages(id,project_id,role,content,created,agent_id) VALUES(?,?,?,?,?,?)",
            ("msg-default-"+pid,pid,"user","default-only",now(),default_agent),
        )
        conn.execute(
            "INSERT INTO messages(id,project_id,role,content,created,agent_id) VALUES(?,?,?,?,?,?)",
            ("msg-specialist-"+pid,pid,"user","specialist-only",now(),specialist),
        )

    default_history = client.get(
        f"/api/projects/{pid}/messages?agent_id={default_agent}"
    ).raise_for_status().json()
    specialist_history = client.get(
        f"/api/projects/{pid}/messages?agent_id={specialist}"
    ).raise_for_status().json()
    assert [m["content"] for m in default_history] == ["default-only"]
    assert [m["content"] for m in specialist_history] == ["specialist-only"]


def test_terminal_requires_approval(monkeypatch):
    project = client.post("/api/projects", json={"name": "Approval test"}).raise_for_status().json()
    async def deny_command(*args, **kwargs):
        return False
    monkeypatch.setattr(app_module, "wait_for_shell_approval", deny_command)

    response = client.post("/api/terminal", json={
        "project_id": project["id"],
        "command": "touch must-not-exist.txt",
    })
    assert response.status_code == 403
    files = client.get(f"/api/files/{project['id']}").raise_for_status().json()
    assert all(item["name"] != "must-not-exist.txt" for item in files)

def test_supabase_users_cannot_access_each_others_workspaces(monkeypatch):
    async def fake_supabase_user_id(token):
        return token if token in {"user-a", "user-b"} else None

    monkeypatch.setattr(app_module, "SUPABASE_URL", "https://auth.example.test")
    monkeypatch.setattr(app_module, "SUPABASE_PUBLISHABLE_KEY", "test-publishable-key")
    monkeypatch.setattr(app_module, "supabase_user_id", fake_supabase_user_id)

    user_a = TestClient(app, headers={"Authorization": "Bearer user-a"})
    user_b = TestClient(app, headers={"Authorization": "Bearer user-b"})
    created = user_a.post("/api/projects", json={"name": "A private workspace"})
    assert created.status_code == 200
    pid = created.json()["id"]

    assert [p["id"] for p in user_a.get("/api/projects").json()] == [pid]
    assert user_b.get("/api/projects").json() == []
    assert user_b.get(f"/api/agents/{pid}").status_code == 404
    with user_a.websocket_connect(f"/ws/{pid}", subprotocols=["skysource", "bearer.user-a"]) as socket:
        socket.send_text("ping")
    from fastapi import WebSocketDisconnect
    try:
        with user_b.websocket_connect(f"/ws/{pid}", subprotocols=["skysource", "bearer.user-b"]):
            assert False, "another account must not subscribe to this workspace"
    except WebSocketDisconnect as exc:
        assert exc.code == 4404
    assert user_b.get(f"/api/projects/{pid}/tasks").status_code == 404
    assert user_b.post(f"/api/tasks/not-a-task/cancel").status_code == 404
    for index in range(4):
        assert user_a.post("/api/projects", json={"name": f"Extra {index}"}).status_code == 200
    assert user_a.post("/api/projects", json={"name": "Over quota"}).status_code == 429
    for index in range(4):
        response = user_a.post("/api/agents", json={"project_id": pid, "name": f"Agent {index}", "instructions": "Specialist"})
        assert response.status_code == 200
    assert user_a.post("/api/agents", json={"project_id": pid, "name": "Over quota", "instructions": "Specialist"}).status_code == 429
    agents = user_a.get(f"/api/agents/{pid}").json()
    async def fake_run_agent(task_id, *args, **kwargs):
        app_module.RUNNING.pop(task_id, None)
        app_module.RUNNING_OWNER.pop(task_id, None)
    monkeypatch.setattr(app_module, "run_agent", fake_run_agent)
    team = user_a.post("/api/orchestrate", json={"project_id": pid, "message": "Compare two approaches", "agent_ids": [agents[0]["id"], agents[1]["id"]]})
    assert team.status_code == 200
    assert len(team.json()["tasks"]) == 2
    assert user_b.post("/api/orchestrate", json={"project_id": pid, "message": "steal", "agent_ids": [agents[0]["id"], agents[1]["id"]]}).status_code == 404
    app_module.RUNNING.clear()
    app_module.RUNNING_OWNER.clear()

    user_a.put("/api/settings", json={"model": "user-a-model", "api_key": "user-a-secret-key", "github_token": "ghp-user-a-secret"})
    user_b.put("/api/settings", json={"model": "user-b-model", "api_key": "user-b-secret-key"})
    assert user_a.get("/api/settings").json()["model"] == "user-a-model"
    assert user_b.get("/api/settings").json()["model"] == "user-b-model"
    assert user_a.get("/api/settings").json()["has_key"] is True
    assert user_a.get("/api/settings").json()["has_github_token"] is True
    assert user_b.get("/api/settings").json()["has_github_token"] is False
    assert user_b.get("/api/settings").json()["has_key"] is True
    with db() as conn:
        encrypted = conn.execute("SELECT value FROM user_settings WHERE owner_id=? AND key='api_key'", ("user-a",)).fetchone()["value"]
    assert encrypted.startswith("enc:v1:")
    assert "user-a-secret-key" not in encrypted
    with db() as conn:
        github_encrypted = conn.execute("SELECT value FROM user_settings WHERE owner_id=? AND key='github_token'", ("user-a",)).fetchone()["value"]
    assert github_encrypted.startswith("enc:v1:")
    assert "ghp-user-a-secret" not in github_encrypted
    assert user_a.post("/api/terminal", json={"project_id": pid, "command": "id"}).status_code == 503
    assert user_a.put("/api/settings", json={"base_url": "https://127.0.0.1:8000/v1"}).status_code == 400
    app_module.RUNNING_OWNER.update({"active-a": "user-a", "active-b": "user-a"})
    try:
        limited = user_a.post("/api/chat", json={"project_id": pid, "message": "must be rate limited"})
        assert limited.status_code == 429
    finally:
        app_module.RUNNING_OWNER.clear()

def test_github_repository_validation_and_workspace_boundary(tmp_path):
    from github_runtime import _repo, clone_repository
    assert _repo("owner/repository") == "owner/repository"
    try:
        _repo("../outside")
        assert False, "invalid repository names must be rejected"
    except ValueError:
        pass
    try:
        asyncio.run(clone_repository(tmp_path, "owner/repository", destination="../../outside"))
        assert False, "repository extraction must stay inside the agent workspace"
    except ValueError:
        pass

def test_sandbox_requires_current_boot_firewall_marker(tmp_path, monkeypatch):
    import os
    import sandbox_runtime

    class Network:
        def __init__(self, subnet, icc=None):
            self.attrs = {
                "IPAM": {"Config": [{"Subnet": subnet}]},
                "Options": {"com.docker.network.bridge.enable_icc": icc} if icc is not None else {},
            }

    class Networks:
        def get(self, name):
            return {
                "skysource_default": Network("172.18.0.0/16"),
                "skysource-agent-egress": Network("172.19.0.0/16", "false"),
            }[name]

    class Docker:
        networks = Networks()

    monkeypatch.setenv("SKYSOURCE_SANDBOX_ENABLED", "true")
    monkeypatch.setenv("SKYSOURCE_EGRESS_GUARD_READY", "true")
    monkeypatch.setattr(sandbox_runtime, "DATA_DIR", tmp_path)
    monkeypatch.setattr(sandbox_runtime, "_client", lambda: Docker())
    assert sandbox_runtime.enabled() is False
    marker = tmp_path / ".egress-guard-ready"
    marker.write_text("\n".join([
        "app_network=skysource_default",
        "app_subnet=172.18.0.0/16",
        "shell_network=skysource-agent-egress",
        "shell_subnet=172.19.0.0/16",
    ]) + "\n")
    assert sandbox_runtime.enabled() is True

    # A recreated network with a different subnet or ICC enabled must fail
    # closed rather than start an unprotected shell container.
    original = Networks.get
    monkeypatch.setattr(Networks, "get", lambda self, name: Network("172.20.0.0/16", "false") if name == "skysource-agent-egress" else original(self, name))
    assert sandbox_runtime.enabled() is False
    monkeypatch.setattr(Networks, "get", original)
    os.utime(marker, (1, 1))
    assert sandbox_runtime.enabled() is False


def test_approval_event_is_authorized_before_mutation(monkeypatch):
    async def fake_supabase_user_id(token):
        return token if token in {"approval-owner", "other-user"} else None

    monkeypatch.setattr(app_module, "SUPABASE_URL", "https://auth.example.test")
    monkeypatch.setattr(app_module, "SUPABASE_PUBLISHABLE_KEY", "test-publishable-key")
    monkeypatch.setattr(app_module, "supabase_user_id", fake_supabase_user_id)

    owner = TestClient(app, headers={"Authorization": "Bearer approval-owner"})
    other = TestClient(app, headers={"Authorization": "Bearer other-user"})
    project = owner.post("/api/projects", json={"name": "Approval ownership"}).raise_for_status().json()

    with db() as conn:
        cursor = conn.execute(
            "INSERT INTO events(project_id,task_id,type,data,created) VALUES(?,?,?,?,?)",
            (project["id"], None, "approval_required",
             '{"command":"echo safe","decision":"pending"}', now()),
        )
        event_id = cursor.lastrowid

    denied = other.post(f"/api/approvals/{event_id}", json={"approve": True})
    assert denied.status_code == 404
    with db() as conn:
        payload = conn.execute("SELECT data FROM events WHERE id=?", (event_id,)).fetchone()["data"]
    assert '"decision":"pending"' in payload

    approved = owner.post(f"/api/approvals/{event_id}", json={"approve": True})
    assert approved.status_code == 200
    assert approved.json()["decision"] == "approved"
    repeated = owner.post(f"/api/approvals/{event_id}", json={"approve": False})
    assert repeated.status_code == 409

def test_idle_browser_cleanup_stops_only_stale_profiles(tmp_path, monkeypatch):
    import os
    import sandbox_runtime

    class Container:
        def __init__(self, project_id, agent_id):
            self.labels = {"workspace": project_id, "agent": agent_id}
            self.status = "running"
            self.stopped = False

        def reload(self):
            return None

        def stop(self, timeout=5):
            self.stopped = True
            self.status = "exited"

    class Containers:
        def __init__(self, items):
            self.items = items

        def list(self, all=True, filters=None):
            return self.items

    old = Container("project-old", "agent-old")
    recent = Container("project-recent", "default-project-recent")
    old_marker = tmp_path / "agent-workspaces" / "project-old" / "agent-old" / ".skysource" / "browser.last_used"
    recent_marker = tmp_path / "workspaces" / "project-recent" / ".skysource" / "browser.last_used"
    old_marker.parent.mkdir(parents=True)
    recent_marker.parent.mkdir(parents=True)
    old_marker.touch()
    recent_marker.touch()
    os.utime(old_marker, (1, 1))

    class Docker:
        containers = Containers([old, recent])

    monkeypatch.setattr(sandbox_runtime, "DATA_DIR", tmp_path)
    monkeypatch.setattr(sandbox_runtime, "enabled", lambda: True)
    monkeypatch.setattr(sandbox_runtime, "_client", lambda: Docker())

    assert sandbox_runtime.cleanup_idle_browsers(900) == 1
    assert old.stopped is True
    assert recent.stopped is False

def test_terminal_cwd_is_persistent_and_confined_to_agent_workspace(tmp_path):
    import sandbox_runtime

    (tmp_path / ".skysource").mkdir()
    (tmp_path / "repos" / "demo").mkdir(parents=True)
    state = tmp_path / ".skysource" / "terminal.cwd"
    state.write_text("repos/demo")
    assert sandbox_runtime._container_cwd(tmp_path) == "/workspace/repos/demo"

    state.write_text("../../outside")
    assert sandbox_runtime._container_cwd(tmp_path) == "/workspace"
    state.write_text("/etc")
    assert sandbox_runtime._container_cwd(tmp_path) == "/workspace"

    outside = tmp_path.parent / "outside-workspace"
    outside.mkdir(exist_ok=True)
    (tmp_path / "escape").symlink_to(outside, target_is_directory=True)
    state.write_text("escape")
    assert sandbox_runtime._container_cwd(tmp_path) == "/workspace"
