"""Cloud snapshot persistence for SkySource's free hosted instance.

The app database and project workspace files are compressed and stored in a
private-by-policy Supabase table. Browser profiles and runtime caches are excluded.
"""
import base64
import io
import os
import zipfile
from pathlib import Path

import httpx


def _settings():
    url = os.getenv("SUPABASE_URL", "").rstrip("/")
    key = os.getenv("SUPABASE_PUBLISHABLE_KEY", "")
    token = os.getenv("SKYSOURCE_CLOUD_TOKEN", "")
    if not (url and key and token):
        return None
    return url, key, token


def _request(method: str, payload=None):
    config = _settings()
    if not config:
        raise RuntimeError("Cloud persistence is not configured")
    url, key, token = config
    response = httpx.request(
        method,
        url + "/rest/v1/skysource_snapshots",
        headers={
            "apikey": key,
            "Authorization": "Bearer " + key,
            "x-skysource-token": token,
            "Content-Type": "application/json",
            "Prefer": "resolution=merge-duplicates,return=minimal",
        },
        params={"select": "payload", **({"on_conflict": "singleton"} if method == "POST" else {})},
        json=payload,
        timeout=25.0,
    )
    response.raise_for_status()
    return response.json() if response.content else None


def restore_snapshot(data_dir: Path, db_path: Path) -> bool:
    """Restore the most recent database/workspace archive before app init."""
    if not _settings():
        return False
    try:
        rows = _request("GET")
        if not rows:
            return True
        payload = rows[0].get("payload") or {}
        encoded = payload.get("archive")
        if not encoded:
            return True
        raw = base64.b64decode(encoded, validate=True)
        root = data_dir.resolve()
        with zipfile.ZipFile(io.BytesIO(raw), "r") as archive:
            for item in archive.infolist():
                name = item.filename
                if not (name == "skysource.db" or name.startswith("workspaces/")):
                    continue
                target = (root / name).resolve()
                if target != root and root not in target.parents:
                    continue
                archive.extract(item, root)
        (data_dir / "workspaces").mkdir(parents=True, exist_ok=True)
        return True
    except Exception as exc:
        print("SkySource cloud restore failed; cloud writes disabled:", type(exc).__name__)
        return False


def persist_snapshot(data_dir: Path, db_path: Path) -> bool:
    """Save SQLite and project files after a successful local change."""
    if not _settings() or not db_path.exists():
        return False
    try:
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            archive.write(db_path, "skysource.db")
            workspaces = data_dir / "workspaces"
            if workspaces.exists():
                for path in workspaces.rglob("*"):
                    if not path.is_file() or path.is_symlink():
                        continue
                    relative = path.relative_to(data_dir)
                    if any(part in {".git", ".venv", "node_modules", "__pycache__"} for part in relative.parts):
                        continue
                    archive.write(path, relative.as_posix())
        compressed = buffer.getvalue()
        if len(compressed) > 8 * 1024 * 1024:
            print("SkySource cloud snapshot skipped: compressed archive exceeds 8 MB")
            return False
        encoded = base64.b64encode(compressed).decode("ascii")
        _request("POST", {"singleton": True, "payload": {"archive": encoded}})
        return True
    except Exception as exc:
        print("SkySource cloud snapshot failed:", type(exc).__name__)
        return False
