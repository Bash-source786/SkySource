# SkySource

**An open-source coding-agent workspace with a hosted browser studio and a full local runtime.**

SkySource currently has two distinct ways to use it. They share the project, but they do not have the same execution capabilities.

## Hosted SkySource Studio

Open [SkySource Studio](https://skysource-studio-live.onrender.com) in a desktop, tablet or mobile browser.

- Create multiple named agents with separate projects and conversations.
- Run two specialist agents in parallel on the same task, each with its own files, memory and browser profile.
- Clone public/private GitHub repositories, create branches, commit and push selected workspace files, and open pull requests using a per-user fine-grained token.
- Configure each agent's role instructions, persistent memory and model preference.
- Sign in with email/password to sync agent settings, memory, files and conversations across devices.
- Choose an AI provider/model and use your own provider key. Keys stay in the current browser session and are not uploaded or synced.
- Edit project files, export projects and preview HTML/CSS/JavaScript in an isolated iframe.
- Use browser speech recognition for voice input and device text-to-speech for spoken replies where the browser supports them.
- Public self-service registration; usage is subject to Supabase, hosting and model-provider limits.

**Important boundary:** Hosted Studio is a cloud-synced browser coding workspace, not a remote computer. The agent loop and preview run in the browser. It does not currently provide a hosted Linux terminal, Node/npm processes, isolated per-agent cloud computers, remote browser automation or durable background agents. AI coding requires a provider API key; free model availability and quotas depend on the provider. See [Studio setup and limitations](./studio/README.md) and [cloud account setup](./studio/CLOUD_SETUP.md).

## Self-hosted full runtime

The Docker runtime below runs SkySource, a terminal, Playwright browser, persistent files and local Ollama inference together on one machine. Private local mode is single-owner. The Oracle deployment enables Supabase account mode and per-agent Docker isolation for public sign-up on one shared host.

In account mode, projects and settings are owner-scoped, provider/GitHub credentials are encrypted at rest, and each agent receives a separate resource-limited shell container and browser container/profile. The whole service still shares one VM and its finite resources; it is not high availability.

## Quick start (Docker - recommended for the full local runtime)

Requirements: Docker Desktop or Docker Engine with Docker Compose, plus enough free disk space and RAM for the local model. The first start downloads the Ollama image and model and can take a while.

```bash
git clone https://github.com/Bash-source786/SkySource.git
cd SkySource
cp .env.example .env
python -c "from pathlib import Path; import secrets; p=Path('.env'); s=p.read_text(); s=s.replace('SKYSOURCE_ACCESS_TOKEN=', 'SKYSOURCE_ACCESS_TOKEN='+secrets.token_urlsafe(32)); p.write_text(s)"
docker compose up --build -d
```

Open http://localhost:8000. SkySource, Chromium and Ollama all run on this same machine. The default model is `qwen3:4b`. The model is downloaded once and retained in the `ollama_models` Docker volume. On first API use, paste the generated bearer token from the `.env` file when prompted. Keep that token private; it grants access to the workspace, terminal and browser.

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

The private local API fails closed if `SKYSOURCE_ACCESS_TOKEN` is missing and rejects requests without the matching bearer token. The Oracle bootstrap enables Supabase account mode; protected HTTP and WebSocket requests are checked against Supabase Auth, project/workspace/settings access is owner-scoped, and the shared token is not accepted as a bypass in account mode. Public account mode requires the sandbox image and current host egress-firewall readiness marker; shell/browser actions fail closed if either is unavailable.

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
| `SKYSOURCE_ACCESS_TOKEN` | Private single-owner bearer token; ignored as a bypass when Supabase account mode is enabled |
| `SUPABASE_URL` | Supabase project URL; set with the publishable key to enable account mode |
| `SUPABASE_PUBLISHABLE_KEY` | Public Supabase publishable key used to validate account sessions |
| `CREDENTIAL_ENCRYPTION_KEY` | Optional Fernet key for provider credentials; if omitted, a 0600 key is generated in persistent `DATA_DIR` |
| `SKYSOURCE_SANDBOX_ENABLED` | Set `true` after building the per-agent sandbox image and mounting the Docker socket |
| `SKYSOURCE_EGRESS_GUARD_READY` | Set `true` only after the host firewall blocks private and metadata destinations from the shell network |
| `SKYSOURCE_SANDBOX_IMAGE` | Isolated agent image (default `skysource-agent-sandbox:latest`) |
| `SKYSOURCE_DOCKER_NETWORK` | Internal Compose network used only by the isolated browser container |
| `SKYSOURCE_HOST_DATA_DIR` | Absolute host path to the persistent data folder, required for Docker bind mounts |
| `DOCKER_GID` | Host Docker socket group ID added to the backend container |

## Security

SkySource can execute shell commands and operate authenticated browser sessions. Run it on a dedicated machine or in the supplied container, keep shell approvals enabled, back up persistent data and never mount sensitive host paths into the agent workspace. Do not enable automatic shell approval on an internet-exposed service.

Account mode validates Supabase sessions, enforces owner-scoped workspace and settings access, and encrypts each user's saved provider and GitHub API tokens at rest. The encryption key is stored separately in the persistent data directory; back it up with the database or saved credentials cannot be recovered. With `SKYSOURCE_SANDBOX_ENABLED=true`, cloud-account terminal commands run in per-agent containers on a dedicated egress network whose host firewall blocks the app network, private address ranges and cloud metadata, disables shell-container-to-shell-container communication, and allows public package registries; browser automation runs in a separate per-agent browser container with a dedicated profile and no published host port. Both have resource limits and no Docker socket. The backend's Docker socket is a privileged host capability, so keep the backend patched and never expose its internal port. Cloud mode is capacity-limited to four concurrent runs globally and two per account, five workspaces and 20 agents per account, with a 100 MB file-tool quota per agent workspace. Two-agent team runs use both per-account concurrent slots. Local private mode remains a trusted single-owner runtime.

### Experimental free cloud VM option

The [Oracle Always Free deployment path](./deploy/oracle/README.md) provides an ARM64 VM bootstrap, Docker runtime, DuckDNS hostname and automatic HTTPS. It is still a **single-owner private runtime**, not a public multi-user service. Oracle may reclaim idle free instances, and account verification may require a payment card. Do not upgrade the account or provision paid resources.

## Development

```bash
pip install -r requirements.txt
python -m py_compile app.py browser_runtime.py skysource.py
pytest -q
```

## License

Apache-2.0
