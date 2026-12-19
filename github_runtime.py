"""GitHub repository operations for a user's own workspace."""
import base64
import io
import re
import stat
import zipfile
from pathlib import Path, PurePosixPath
from urllib.parse import quote, urlparse

import httpx

API = "https://api.github.com"
REPO_RE = re.compile(r"^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$")

def _repo(value: str) -> str:
    value = value.strip()
    if not REPO_RE.fullmatch(value) or any(part in {".", ".."} for part in value.split("/", 1)):
        raise ValueError("Repository must use a valid owner/name format.")
    return value

def _headers(token: str = ""):
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "SkySource-Agent",
    }
    if token:
        headers["Authorization"] = "Bearer " + token
    return headers

async def _archive_bytes(client: httpx.AsyncClient, url: str, headers: dict):
    async with client.stream("GET", url, headers=headers) as response:
        if response.status_code in {301, 302, 303, 307, 308}:
            return None, response.headers.get("location", "")
        if response.status_code >= 400:
            await response.aread()
            raise _error(response)
        data = bytearray()
        async for chunk in response.aiter_bytes():
            data.extend(chunk)
            if len(data) > 25 * 1024 * 1024:
                raise RuntimeError("Repository archive exceeds the 25 MB download limit.")
        return bytes(data), ""

def _error(response: httpx.Response) -> RuntimeError:
    try:
        message = response.json().get("message", "GitHub request failed.")
    except ValueError:
        message = "GitHub request failed."
    return RuntimeError(f"GitHub API {response.status_code}: {message}")

async def clone_repository(workspace: Path, repo: str, token: str = "", ref: str = "", destination: str = "repos"):
    repo = _repo(repo)
    root = (workspace / destination).resolve()
    if not root.is_relative_to(workspace.resolve()):
        raise ValueError("Repository destination must stay inside the agent workspace.")
    headers = _headers(token)
    async with httpx.AsyncClient(timeout=60, trust_env=False, follow_redirects=False) as client:
        info = await client.get(f"{API}/repos/{repo}", headers=headers)
        if info.status_code >= 400:
            raise _error(info)
        branch = ref.strip() or info.json().get("default_branch", "main")
        if not branch or len(branch) > 200:
            raise ValueError("Invalid branch or tag name.")
        archive_url = f"{API}/repos/{repo}/zipball/{quote(branch, safe='')}"
        archive_data, location = await _archive_bytes(client, archive_url, headers)
        if location:
            parsed = urlparse(location)
            if parsed.scheme != "https" or parsed.hostname != "codeload.github.com":
                raise RuntimeError("GitHub returned an unexpected archive host.")
            archive_data, second_location = await _archive_bytes(client, location, _headers())
            if second_location:
                raise RuntimeError("GitHub archive redirected more than once.")
    root.mkdir(parents=True, exist_ok=True)
    repo_dir = (root / repo.split("/", 1)[1]).resolve()
    if not repo_dir.is_relative_to(root):
        raise ValueError("Invalid repository destination.")
    repo_dir.mkdir(parents=True, exist_ok=True)
    count = 0
    total = 0
    with zipfile.ZipFile(io.BytesIO(archive_data)) as bundle:
        members = bundle.infolist()
        if len(members) > 1500:
            raise RuntimeError("Repository contains too many files.")
        for item in members:
            parts = PurePosixPath(item.filename).parts
            if len(parts) < 2 or item.is_dir():
                continue
            mode = (item.external_attr >> 16) & 0o170000
            if mode == stat.S_IFLNK:
                continue
            relative = PurePosixPath(*parts[1:])
            if relative.is_absolute() or any(part in {"", ".", ".."} for part in relative.parts):
                continue
            total += item.file_size
            if total > 100 * 1024 * 1024:
                raise RuntimeError("Repository expands beyond the 100 MB workspace limit.")
            target = (repo_dir / Path(*relative.parts)).resolve()
            if not target.is_relative_to(repo_dir):
                raise RuntimeError("Repository archive contains an unsafe path.")
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(bundle.read(item))
            count += 1
    return {"repository": repo, "branch": branch, "path": str(repo_dir.relative_to(workspace)), "files": count, "bytes": total}

async def commit_files(workspace: Path, repo: str, token: str, branch: str, message: str, files: list[str], repo_path: str = "repos"):
    repo = _repo(repo)
    if not token:
        raise RuntimeError("Add a GitHub fine-grained token in SkySource settings before pushing changes.")
    if not branch or len(branch) > 200 or not message.strip() or len(message) > 500:
        raise ValueError("A valid branch and commit message are required.")
    if not files or len(files) > 50:
        raise ValueError("Choose between 1 and 50 files to commit.")
    root = (workspace / repo_path).resolve()
    if not root.is_relative_to(workspace.resolve()):
        raise ValueError("Invalid local repository path.")
    entries = []
    total = 0
    for name in dict.fromkeys(files):
        relative = PurePosixPath(name)
        if relative.is_absolute() or any(part in {"", ".", ".."} for part in relative.parts):
            raise ValueError("File paths must stay inside the cloned repository.")
        path = (root / Path(*relative.parts)).resolve()
        if not path.is_relative_to(root) or not path.is_file() or path.is_symlink():
            raise ValueError(f"File not found or unsafe: {name}")
        content = path.read_bytes()
        total += len(content)
        if len(content) > 1_000_000 or total > 25 * 1024 * 1024:
            raise ValueError("Commit payload exceeds the file-size limit.")
        entries.append((name, content, path.stat().st_mode))
    headers = _headers(token)
    async with httpx.AsyncClient(timeout=45, trust_env=False, follow_redirects=False) as client:
        ref_url = f"{API}/repos/{repo}/git/ref/heads/{quote(branch, safe='/')}"
        ref_response = await client.get(ref_url, headers=headers)
        if ref_response.status_code >= 400:
            raise _error(ref_response)
        parent_sha = ref_response.json()["object"]["sha"]
        commit_response = await client.get(f"{API}/repos/{repo}/git/commits/{parent_sha}", headers=headers)
        if commit_response.status_code >= 400:
            raise _error(commit_response)
        base_tree = commit_response.json()["tree"]["sha"]
        tree_entries = []
        for name, content, mode in entries:
            blob = await client.post(
                f"{API}/repos/{repo}/git/blobs",
                headers=headers,
                json={"content": base64.b64encode(content).decode("ascii"), "encoding": "base64"},
            )
            if blob.status_code >= 400:
                raise _error(blob)
            tree_entries.append({
                "path": str(PurePosixPath(name)),
                "mode": "100755" if mode & stat.S_IXUSR else "100644",
                "type": "blob",
                "sha": blob.json()["sha"],
            })
        tree = await client.post(
            f"{API}/repos/{repo}/git/trees",
            headers=headers,
            json={"base_tree": base_tree, "tree": tree_entries},
        )
        if tree.status_code >= 400:
            raise _error(tree)
        commit = await client.post(
            f"{API}/repos/{repo}/git/commits",
            headers=headers,
            json={"message": message, "tree": tree.json()["sha"], "parents": [parent_sha]},
        )
        if commit.status_code >= 400:
            raise _error(commit)
        update = await client.patch(ref_url, headers=headers, json={"sha": commit.json()["sha"], "force": False})
        if update.status_code >= 400:
            raise _error(update)
    return {"repository": repo, "branch": branch, "commit": commit.json()["sha"], "url": commit.json().get("html_url")}

async def create_branch(repo: str, token: str, branch: str, base: str = "main"):
    repo = _repo(repo)
    if not token:
        raise RuntimeError("Add a GitHub fine-grained token in SkySource settings before creating a branch.")
    if not branch or len(branch) > 200 or branch.startswith("/") or ".." in branch or " " in branch:
        raise ValueError("Invalid branch name.")
    async with httpx.AsyncClient(timeout=30, trust_env=False, follow_redirects=False) as client:
        base_ref = await client.get(
            f"{API}/repos/{repo}/git/ref/heads/{quote(base, safe='/')}",
            headers=_headers(token),
        )
        if base_ref.status_code >= 400:
            raise _error(base_ref)
        created = await client.post(
            f"{API}/repos/{repo}/git/refs",
            headers=_headers(token),
            json={"ref": "refs/heads/" + branch, "sha": base_ref.json()["object"]["sha"]},
        )
        if created.status_code >= 400:
            raise _error(created)
    return {"repository": repo, "branch": branch, "created": True}

async def create_pull_request(repo: str, token: str, head: str, base: str, title: str, body: str = ""):
    repo = _repo(repo)
    if not token:
        raise RuntimeError("Add a GitHub fine-grained token in SkySource settings before creating a pull request.")
    if not head or not base or not title.strip() or len(title) > 250 or len(body) > 5000:
        raise ValueError("A valid title, head branch, and base branch are required.")
    async with httpx.AsyncClient(timeout=30, trust_env=False, follow_redirects=False) as client:
        response = await client.post(
            f"{API}/repos/{repo}/pulls",
            headers=_headers(token),
            json={"title": title, "head": head, "base": base, "body": body},
        )
        if response.status_code >= 400:
            raise _error(response)
        result = response.json()
    return {"number": result["number"], "title": result["title"], "url": result["html_url"], "state": result["state"]}
