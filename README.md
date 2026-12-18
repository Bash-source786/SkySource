# SkySource

**Your open-source, persistent AI workspace.** Run agents in a server-side workspace and control them from any browser: chat, terminal, files, tasks and live activity.

SkySource is designed as a self-hostable alternative to cloud coding-agent workspaces. The browser is the control surface; work continues on the server when the browser closes.

## Features
- Persistent projects, conversations, tasks and event history (SQLite).
- Chat-driven agent runtime using any OpenAI-compatible chat-completions endpoint.
- Tool use for workspace file operations, shell commands and task planning.
- Interactive terminal over WebSocket, with command output streamed live.
- Browser-based file explorer and task/activity view.
- Configurable approval gate for shell commands and file writes.
- Docker deployment and local development.

## Quick start

Requires Python 3.11+.

```bash
cp .env.example .env
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app:app --host 0.0.0.0 --port 8000
```

Open http://localhost:8000. Configure the model endpoint and key in Settings.

## Docker

```bash
docker compose up --build
```

The workspace and SQLite database persist in the `./data` volume. Put the app behind HTTPS and an authenticated reverse proxy before exposing it publicly.

## Model configuration
SkySource supports OpenAI-compatible `/v1/chat/completions` APIs. Set `MODEL_BASE_URL`, `MODEL_NAME` and `MODEL_API_KEY` in the environment, or configure them in the Settings screen. The model must support tool/function calling for autonomous tool use.

## Security
- Keep SkySource private until authentication and network policy are configured.
- Run it as an unprivileged user and isolate it in a dedicated container/VM.
- Do not mount sensitive host directories into the workspace.
- Shell execution is restricted to the workspace, but this is not a substitute for OS/container isolation.
- Approval mode is enabled by default for shell commands.
- Never expose the service directly to the public internet without TLS, authentication and rate limiting.

## Architecture
- `app.py`: FastAPI API, agent loop, persistence and WebSocket terminal.
- `static/`: responsive browser application.
- `data/`: persistent database and agent workspaces.
- `Dockerfile` / `docker-compose.yml`: portable deployment.

## Roadmap
Provider adapters, GitHub import/sync, browser automation, encrypted secrets, multi-user authentication, stronger per-agent container isolation and mobile push notifications.

## License
Apache-2.0
