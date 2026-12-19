# SkySource

**An open-source coding-agent workspace with a hosted browser studio and a full local runtime.**

SkySource currently has two distinct ways to use it. They share the project, but they do not have the same execution capabilities.

## Hosted SkySource Studio

Open [SkySource Studio](https://skysource-studio-live.onrender.com) in a desktop, tablet or mobile browser.

- Create multiple named agents with separate projects, conversations, instructions, memory and model preferences.
- Sign in to sync workspaces and files across devices.
- Connect a Railway workspace to give each agent its own isolated Linux computer, terminal and Playwright browser.
- Run durable background agent tasks that continue after the browser tab closes.
- Restore agent computers from full filesystem checkpoints; source files are also synchronized to Supabase.
- Choose an OpenAI-compatible model provider. API keys are encrypted server-side and never passed into the sandbox.
- Public self-service registration; there is no arbitrary SkySource account cap.

The hosted runtime requires the Supabase Edge Function and runtime migration, plus Railway Sandboxes enabled through Priority Boarding. Use a free Railway workspace with no payment method or paid overage for a strict £0 compute budget. SkySource cannot set Railway's provider-side billing cap and never silently upgrades or falls back to paid compute. AI inference may have separate provider limits or charges. See [Studio documentation](./studio/README.md) and [cloud setup](./studio/CLOUD_SETUP.md).

## Self-hosted full runtime

The Docker runtime below runs SkySource, a terminal, Playwright browser, persistent files and local Ollama inference together on one machine. It is a single-owner installation, not a public multi-tenant service. It is the option for users who need a real terminal and browser controlled by the agent without relying on hosted model inference.

## Quick start (Docker - recommended for the full local runtime)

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
