# SkySource

**An open-source persistent AI computer.** Create specialist agents, give each a workspace and persistent browser, then control them from a web app or terminal. Agents keep their files, browser profile, task history and long-term memory between sessions.

SkySource is built to be self-hosted and provider-flexible. It uses any OpenAI-compatible chat-completions endpoint with tool calling.

## What it does

- **Persistent workspaces:** project files, conversations, tasks and activity history stored in SQLite and a mounted data volume.
- **Persistent browser:** Playwright Chromium with a separate on-disk browser profile for each workspace. Agents can navigate, inspect pages, click, fill forms, press keys and capture screenshots.
- **Specialist agents:** create named agents with their own role instructions inside a workspace.
- **Long-term memory:** agents can save and search durable notes and instructions.
- **Terminal and filesystem:** run developer commands, read/write files and inspect project folders.
- **Web control panel:** chat, select agents, inspect live activity, view browser screenshots, browse files and use a terminal.
- **CLI:** send tasks, inspect status, run commands, open browser pages and manage agents from a terminal.
- **Approvals:** agent shell commands require approval by default.
- **Portable deployment:** Docker Compose with persistent storage.

## Quick start

Requires Python 3.11+ and a Chromium-compatible Linux/macOS environment.

```bash
git clone https://github.com/Bash-source786/SkySource.git
cd SkySource
cp .env.example .env
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
playwright install chromium
uvicorn app:app --host 0.0.0.0 --port 8000
```

Open http://localhost:8000. Open Settings and configure an OpenAI-compatible API base URL, model and API key.

## Docker

```bash
cp .env.example .env
# Set MODEL_API_KEY and a long random SKYSOURCE_ACCESS_TOKEN in .env
docker compose up --build -d
```

The application and Chromium run in the container. The `./data` volume stores SQLite, workspaces and browser profiles across restarts. For a free ephemeral host, configure the three Supabase variables above to enable compressed database/workspace snapshots. Browser profiles are not included in cloud snapshots.

## Environment variables

| Variable | Purpose |
|---|---|
| `MODEL_BASE_URL` | OpenAI-compatible API base URL |
| `MODEL_NAME` | Model identifier |
| `MODEL_API_KEY` | Model API key |
| `DATA_DIR` | Persistent application data directory |
| `AUTO_APPROVE` | Set to `true` to skip agent shell approval; default `false` |
| `SKYSOURCE_ACCESS_TOKEN` | Bearer token protecting API and WebSocket access |
| `SUPABASE_URL` | Supabase project URL for optional free cloud snapshots |
| `SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key used by the server-side snapshot client |
| `SKYSOURCE_CLOUD_TOKEN` | Separate secret required by the snapshot table's row-level security policy |

Set a long random `SKYSOURCE_ACCESS_TOKEN` before exposing the service beyond localhost. The web UI will ask for it when connecting. Keep the service behind HTTPS and a reverse proxy with rate limiting.

## CLI

Set the server URL and, when enabled, the access token:

```bash
export SKYSOURCE_URL=http://localhost:8000
export SKYSOURCE_ACCESS_TOKEN='your-token'
python skysource.py agents
python skysource.py chat "Inspect this repository, fix bugs and run the tests"
python skysource.py status
python skysource.py terminal "pytest -q"
python skysource.py browser https://example.com
python skysource.py new-agent Researcher "Research websites and produce concise cited reports"
```

## Agent browser tools

The agent can use these tools during a task:
- `browser_navigate`: open an HTTP or HTTPS URL.
- `browser_snapshot`: inspect visible page text and controls.
- `browser_click`: click a CSS selector.
- `browser_type`: fill a field.
- `browser_press`: press a key on a selected element.
- `browser_screenshot`: save a screenshot to the workspace.

Browser state is stored under `data/browser-profiles/<workspace-id>`. Treat browser sessions as sensitive: logged-in website sessions and cookies persist on disk.

## Architecture

- `app.py`: FastAPI application, SQLite persistence, agent loop, API and WebSocket events.
- `browser_runtime.py`: persistent Playwright browser profiles and page operations.
- `skysource.py`: terminal client.
- `static/`: responsive web interface.
- `data/`: database, browser profiles and agent workspaces.
- `Dockerfile` / `docker-compose.yml`: portable runtime.

## Security and deployment

SkySource can execute shell commands and operate authenticated browser sessions. Run it in a dedicated container or VM, use a persistent volume, set a strong access token, keep shell approvals enabled, and never mount sensitive host paths into the agent workspace. Use HTTPS when accessed remotely.

The current shell runs inside the SkySource application container; it is not yet a separate per-agent microVM. Do not treat the current Docker container as a hardened multi-tenant boundary or expose an untrusted public signup. For a public multi-user service, add per-user authentication, per-agent container isolation, encrypted credential storage, audit controls and resource quotas first.

## Development

```bash
pip install -r requirements.txt
python -m py_compile app.py browser_runtime.py skysource.py
pytest -q
```

## License

Apache-2.0
