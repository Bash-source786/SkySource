# SkySource

**A free, open-source AI computer that runs on one machine.** SkySource's web app, agent runtime, terminal, persistent browser, files and memory run together on the same host. Control it from the host itself or connect remotely through a private network tunnel.

SkySource is designed to require **no paid API, subscription, hosted database or paid hosting service**. Its default configuration runs local open-source inference through Ollama. The optional hosted-model providers are entirely optional and may have their own pricing or usage limits.

## What it does

- **Single-host runtime:** the web app and agent execute on the same machine.
- **Local AI by default:** Ollama downloads and runs Qwen 3 locally. No API key or model-provider account is needed.
- **Persistent workspaces:** project files, conversations, tasks and activity history stored in SQLite.
- **Persistent browser:** Playwright Chromium with on-disk browser profiles for each workspace.
- **Specialist agents:** create named agents with their own role instructions.
- **Long-term memory:** agents can save and search durable notes.
- **Terminal and filesystem:** run developer commands, read/write files and inspect project folders.
- **Web control panel:** chat, select agents, inspect live activity, view browser screenshots, browse files and use a terminal.
- **iPhone-ready PWA:** install the web app to your home screen when served over HTTPS.
- **Approvals:** shell commands require approval by default.

## Quick start (Docker - recommended)

Requirements: Docker Desktop or Docker Engine with Docker Compose, plus enough free disk space and RAM for the local model. The first start downloads the Ollama image and model and can take a while.

```bash
git clone https://github.com/Bash-source786/SkySource.git
cd SkySource
cp .env.example .env
docker compose up --build -d
```

Open http://localhost:8000. SkySource, Chromium and Ollama all run on this same machine. The default model is `qwen3:4b`. The model is downloaded once and retained in the `ollama_models` Docker volume.

To inspect startup and model download:

```bash
docker compose logs -f ollama-init skysource
```

To stop SkySource without deleting data:

```bash
docker compose down
```

To remove the downloaded model as well (destructive):

```bash
docker compose down -v
```

## Free AI and model choices

The default configuration is local and free to use:

| Setting | Default |
|---|---|
| Provider | Ollama running on the same host |
| Model | `qwen3:4b` |
| API key | Not required (a local placeholder is used for API compatibility) |
| Inference cost | No per-request provider bill |
| Internet needed | For the initial image/model download; not for later local inference |

You can change the model in the chat model selector, provided you have pulled it into Ollama first. For example:

```bash
docker compose exec ollama ollama pull qwen3:1.7b
```

Local inference speed and model quality depend on your computer's CPU, RAM and (where available) GPU. Smaller models use fewer resources but may be less capable with complex computer-use tasks.

Optional hosted providers can be configured in Settings. They are not required, are not guaranteed to be free, and may impose quotas. SkySource does not purchase credits or upgrade accounts on your behalf.

## Persistent data

Docker Compose creates two persistent stores:

- `./data`: SQLite database, agent workspaces and browser profiles.
- `ollama_models`: downloaded local AI models.

These are on the same host as the application. They survive container restarts and normal `docker compose down` operations. Back up the `data` folder and the Docker volume if the information matters. No Supabase account or remote snapshot service is needed.

## Access from an iPhone or another computer

By default, SkySource binds only to `127.0.0.1` on the host. This is intentional: the agent can execute shell commands and control browser sessions, so it must not be exposed to the public internet without authentication and HTTPS.

For private remote access without opening a public port:

1. Install Tailscale on the host machine and your iPhone, then sign both into the same tailnet.
2. On the host, run:

   ```bash
   tailscale serve --bg 8000
   ```

3. Tailscale prints a private HTTPS address for the host. Open that address in Safari on your iPhone while Tailscale is connected.
4. Choose Share → Add to Home Screen to install SkySource as an app.

Tailscale Serve makes the local web app available only to devices/users allowed by your tailnet; it does not make SkySource a public website. It proxies to the loopback-bound app and supplies HTTPS. See the [official Tailscale Serve guide](https://tailscale.com/docs/features/tailscale-serve).

If you deliberately expose SkySource publicly by another method, first set a long random `SKYSOURCE_ACCESS_TOKEN`, put it behind HTTPS and rate limiting, and understand that the current application is a single-owner self-hosted instance, not a secure public multi-tenant SaaS.

## Environment variables

| Variable | Purpose |
|---|---|
| `PORT` | Local web port (default 8000) |
| `MODEL_BASE_URL` | OpenAI-compatible model endpoint; default is bundled Ollama |
| `MODEL_NAME` | Default local model; default `qwen3:4b` |
| `MODEL_API_KEY` | Optional provider key; local Ollama uses `ollama` as a placeholder |
| `OLLAMA_MODEL` | Model downloaded during first startup |
| `DATA_DIR` | Persistent application data directory |
| `AUTO_APPROVE` | Keep `false` to require shell approval |
| `SKYSOURCE_ACCESS_TOKEN` | Bearer token for remote access |

## Security

SkySource can execute shell commands and operate authenticated browser sessions. Run it on a dedicated machine or in the supplied container, keep shell approvals enabled, back up persistent data and never mount sensitive host paths into the agent workspace. Do not enable automatic shell approval on an internet-exposed service.

The current app is designed for one trusted owner per installation. Workspaces are organizational boundaries, not security boundaries between strangers. Do not run a public shared instance for untrusted users until per-user authentication, per-agent sandbox isolation, encrypted credential storage, audit controls and resource quotas are implemented.

## Development

```bash
pip install -r requirements.txt
python -m py_compile app.py browser_runtime.py skysource.py
pytest -q
```

## License

Apache-2.0
