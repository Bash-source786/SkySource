"""Per-agent Docker sandboxes for cloud accounts.

Shell containers use a dedicated egress-only network guarded by host firewall
rules. Browser containers have no host ports or Docker socket and use a
dedicated per-agent workspace/profile.
"""
import asyncio
import hashlib
import os
import secrets
import shlex
import threading
import time
from pathlib import Path

import docker
import httpx
from docker.errors import APIError, ImageNotFound, NotFound

IMAGE = os.getenv("SKYSOURCE_SANDBOX_IMAGE", "skysource-agent-sandbox:latest")
NETWORK = os.getenv("SKYSOURCE_DOCKER_NETWORK", "skysource_default")
SHELL_NETWORK = os.getenv("SKYSOURCE_SHELL_NETWORK", "skysource-agent-egress")
DATA_DIR = Path(os.getenv("DATA_DIR", "/app/data")).resolve()
HOST_DATA_DIR = os.getenv("SKYSOURCE_HOST_DATA_DIR", "").strip()
_lock = threading.RLock()
_docker_client = None

def _network_subnet(network) -> str:
    configs = network.attrs.get("IPAM", {}).get("Config") or []
    return str(configs[0].get("Subnet", "")) if configs else ""


def enabled() -> bool:
    if os.getenv("SKYSOURCE_SANDBOX_ENABLED", "false").lower() != "true":
        return False
    if os.getenv("SKYSOURCE_EGRESS_GUARD_READY", "false").lower() != "true":
        return False
    marker = DATA_DIR / ".egress-guard-ready"
    try:
        boot_time = time.time() - float(Path("/proc/uptime").read_text().split()[0])
        if not marker.is_file() or marker.stat().st_mtime < boot_time:
            return False
        recorded = dict(
            line.split("=", 1) for line in marker.read_text().splitlines() if "=" in line
        )
        if recorded.get("app_network") != NETWORK or recorded.get("shell_network") != SHELL_NETWORK:
            return False
        client = _client()
        app_network = client.networks.get(NETWORK)
        shell_network = client.networks.get(SHELL_NETWORK)
        options = shell_network.attrs.get("Options") or {}
        return (
            options.get("com.docker.network.bridge.enable_icc") == "false"
            and recorded.get("app_subnet") == _network_subnet(app_network)
            and recorded.get("shell_subnet") == _network_subnet(shell_network)
            and bool(recorded.get("app_subnet"))
            and bool(recorded.get("shell_subnet"))
        )
    except Exception:
        # Fail closed if Docker, the firewall marker, or either network cannot
        # be verified. Never create a replacement network without host rules.
        return False

def _identity(project_id: str, agent_id: str) -> str:
    return hashlib.sha256((project_id + ":" + agent_id).encode()).hexdigest()[:20]

def _paths(workspace: Path):
    if not HOST_DATA_DIR:
        raise RuntimeError("SKYSOURCE_HOST_DATA_DIR must point to the host's persistent data directory.")
    relative = workspace.resolve().relative_to(DATA_DIR)
    host_workspace = (Path(HOST_DATA_DIR).resolve() / relative)
    host_workspace.mkdir(parents=True, exist_ok=True)
    state = workspace / ".skysource"
    state.mkdir(parents=True, exist_ok=True)
    token_path = state / "runtime.token"
    if token_path.exists():
        token = token_path.read_text().strip()
    else:
        token = secrets.token_urlsafe(32)
        try:
            fd = os.open(token_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "w") as stream:
                stream.write(token)
        except FileExistsError:
            # Another request for this agent created the token concurrently.
            token = token_path.read_text().strip()
    if len(token) < 32:
        raise RuntimeError("The agent sandbox token is invalid.")
    return host_workspace, token

def _client():
    global _docker_client
    if _docker_client is None:
        _docker_client = docker.from_env(timeout=12)
    return _docker_client

def _ensure(project_id: str, agent_id: str, workspace: Path, kind: str):
    if not enabled():
        raise RuntimeError("Per-agent Docker sandboxing is not enabled on this host.")
    host_workspace, token = _paths(workspace)
    suffix = _identity(project_id, agent_id)
    token_hash = hashlib.sha256(token.encode()).hexdigest()[:20]
    name = f"skysource-{kind}-{suffix}"
    with _lock:
        client = _client()
        if kind == "browser":
            (workspace / ".skysource" / "browser.last_used").touch()
        try:
            desired_image_id = client.images.get(IMAGE).id
        except ImageNotFound as exc:
            raise RuntimeError("The isolated SkySource sandbox image has not been built on this host.") from exc
        try:
            container = client.containers.get(name)
            if container.image.id != desired_image_id or container.labels.get("token_hash") != token_hash:
                container.remove(force=True)
                container = None
        except NotFound:
            container = None
        if container is None:
            environment = {"HOME": "/workspace/.home", "SKYSOURCE_SANDBOX_TOKEN": token}
            options = dict(
                image=IMAGE,
                name=name,
                detach=True,
                user="10001:10001",
                working_dir="/workspace",
                volumes={str(host_workspace): {"bind": "/workspace", "mode": "rw"}},
                environment=environment,
                labels={"app": "skysource", "kind": kind, "workspace": project_id, "agent": agent_id, "token_hash": token_hash},
                mem_limit="768m",
                nano_cpus=500_000_000,
                pids_limit=128,
                cap_drop=["ALL"],
                security_opt=["no-new-privileges:true"],
                read_only=True,
                tmpfs={"/tmp": "rw,noexec,nosuid,size=128m", "/run": "rw,noexec,nosuid,size=16m"},
                restart_policy={"Name": "unless-stopped"},
                shm_size="256m",
            )
            if kind == "shell":
                options["command"] = ["sleep", "infinity"]
                # enabled() has already verified this network against the
                # boot-time firewall marker. Do not recreate it here.
                client.networks.get(SHELL_NETWORK)
                options["network"] = SHELL_NETWORK
            else:
                options["command"] = ["python", "/opt/skysource-agent/server.py"]
                options["network"] = NETWORK
            try:
                container = client.containers.run(**options)
            except (ImageNotFound, APIError) as exc:
                raise RuntimeError("The isolated SkySource sandbox image is unavailable or could not start. Build deploy/sandbox/Dockerfile and check the Docker socket/network configuration.") from exc
        elif container.status != "running":
            container.start()
        container.reload()
        return container, token

def _container_cwd(workspace: Path) -> str:
    state = workspace / ".skysource" / "terminal.cwd"
    try:
        relative = state.read_text().strip().replace("\\", "/")
        if not relative:
            return "/workspace"
        path = Path(relative)
        if path.is_absolute() or any(part in {"", ".", ".."} for part in path.parts):
            return "/workspace"
        root = workspace.resolve()
        target = (root / path).resolve()
        if not target.is_relative_to(root) or not target.is_dir():
            return "/workspace"
        relative_target = target.relative_to(root)
        return "/workspace" if str(relative_target) == "." else "/workspace/" + relative_target.as_posix()
    except OSError:
        return "/workspace"


async def exec_command(project_id: str, agent_id: str, workspace: Path, command: str):
    if not command.strip() or len(command) > 4000:
        raise ValueError("Enter a command under 4,000 characters.")
    def run():
        container, _ = _ensure(project_id, agent_id, workspace, "shell")
        cwd = _container_cwd(workspace)
        command_with_cwd = (
            command
            + "\n__skysource_status=$?; "
            + "case \"$PWD\" in "
            + "/workspace) : > /workspace/.skysource/terminal.cwd ;; "
            + "/workspace/*) printf '%s' \"$PWD\" | cut -c11- > /workspace/.skysource/terminal.cwd ;; "
            + "esac; exit \"$__skysource_status\""
        )
        wrapped = "ulimit -c 0 -f 204800 -n 256; set -o pipefail; timeout 120s bash -lc " + shlex.quote(command_with_cwd) + " 2>&1 | head -c 16000"
        result = container.exec_run(
            ["bash", "-lc", wrapped],
            user="10001:10001",
            workdir=cwd,
            environment={"HOME": "/workspace/.home"},
            demux=True,
        )
        output = result.output
        if isinstance(output, tuple):
            output = b"".join(part or b"" for part in output)
        return {"output": (output or b"").decode(errors="replace")[-16000:], "exit_code": result.exit_code}
    return await asyncio.to_thread(run)

def _browser_url(container):
    container.reload()
    networks = container.attrs.get("NetworkSettings", {}).get("Networks", {})
    network = networks.get(NETWORK) or next(iter(networks.values()), {})
    address = network.get("IPAddress")
    if not address:
        raise RuntimeError("The isolated browser container has no address on the SkySource Docker network.")
    return "http://" + address + ":8765"

async def _browser_request(project_id: str, agent_id: str, workspace: Path, method: str, path: str, body=None):
    container, token = await asyncio.to_thread(_ensure, project_id, agent_id, workspace, "browser")
    url = _browser_url(container) + path
    async with httpx.AsyncClient(timeout=50, trust_env=False, follow_redirects=False) as client:
        response = await client.request(method, url, headers={"Authorization": "Bearer " + token}, json=body)
    if response.status_code >= 400:
        try:
            detail = response.json().get("detail", "Isolated browser request failed.")
        except ValueError:
            detail = "Isolated browser request failed."
        raise RuntimeError(str(detail))
    return response.json()

async def browser_navigate(project_id: str, agent_id: str, workspace: Path, url: str):
    return await _browser_request(project_id, agent_id, workspace, "POST", "/navigate", {"url": url})

async def browser_snapshot(project_id: str, agent_id: str, workspace: Path):
    return await _browser_request(project_id, agent_id, workspace, "GET", "/snapshot")

async def browser_click(project_id: str, agent_id: str, workspace: Path, selector: str):
    return await _browser_request(project_id, agent_id, workspace, "POST", "/click", {"selector": selector})

async def browser_type(project_id: str, agent_id: str, workspace: Path, selector: str, text: str):
    return await _browser_request(project_id, agent_id, workspace, "POST", "/type", {"selector": selector, "text": text})

async def browser_press(project_id: str, agent_id: str, workspace: Path, selector: str, key: str):
    return await _browser_request(project_id, agent_id, workspace, "POST", "/press", {"selector": selector, "key": key})

async def browser_screenshot(project_id: str, agent_id: str, workspace: Path, data_dir: Path):
    import base64
    result = await _browser_request(project_id, agent_id, workspace, "GET", "/screenshot")
    folder = data_dir / "browser-screenshots" / _identity(project_id, agent_id)
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / "latest.png"
    path.write_bytes(base64.b64decode(result["png"], validate=True))
    return str(path)


def cleanup_idle_browsers(idle_seconds: int = 900) -> int:
    """Stop idle browser containers while preserving their mounted profiles."""
    if not enabled():
        return 0
    stopped = 0
    cutoff = time.time() - idle_seconds
    with _lock:
        try:
            containers = _client().containers.list(
                all=True, filters={"label": ["app=skysource", "kind=browser"]}
            )
        except Exception:
            return 0
        for container in containers:
            labels = container.labels or {}
            project_id = labels.get("workspace", "")
            agent_id = labels.get("agent", "")
            if not project_id or not agent_id:
                continue
            if agent_id == "default-" + project_id:
                workspace = DATA_DIR / "workspaces" / project_id
            else:
                workspace = DATA_DIR / "agent-workspaces" / project_id / agent_id
            marker = workspace / ".skysource" / "browser.last_used"
            try:
                last_used = marker.stat().st_mtime
            except OSError:
                last_used = 0
            try:
                container.reload()
                if container.status == "running" and last_used < cutoff:
                    container.stop(timeout=5)
                    stopped += 1
            except Exception:
                continue
    return stopped
