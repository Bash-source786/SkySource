# SkySource Cloud Platform: Build Plan

## Product contract

SkySource is a browser-first, multi-user cloud agent platform. Users can create multiple named agents, configure each agent's role and model, and return to the same agent from any device. Each agent must have an isolated cloud workspace containing its files, browser profile, terminal session, task history and durable memory. Jobs must continue independently of the user's browser session.

The hosted experience is public-by-link: anyone who visits the site can register and use it. There is no four-account cap, invite-only gate, or arbitrary maximum number of registered users. Registration capacity is not the same as compute capacity: each account receives a transparent fair-use allowance, and active jobs are scheduled against available resources. The product must never imply unlimited simultaneous cloud computers. It must not require users to enter a payment card, buy API credits, or provide a paid model-provider key. Because compute and inference are finite, free usage is quota-limited and fair-use controlled. No unlimited or guaranteed 24/7 compute promise is made. When shared free capacity is exhausted, tasks queue, pause or clearly explain the limit; they never silently trigger paid usage.

## Current repository status

The current `main` branch is a single-owner, single-host prototype:
- SQLite stores all workspaces in one database.
- Authentication is an optional shared bearer token, not user accounts.
- Agent shell and browser processes share the application host.
- Workspaces are directories on one host.
- The Ollama model runs beside the application.

This is useful as a prototype and self-hosted mode, but it is not safe to expose as a public multi-tenant service. Do not deploy the current main branch as a shared public instance.

## Public access and AI provider integrations\n\n- Public self-service registration. No fixed cap on registered accounts and no invitation requirement. Apply abuse protection (email verification, rate limits, bot checks and per-account fair-use budgets) rather than a four-user product cap.\n- Provider catalogue with clear model/provider labels, capabilities, context limits and availability. Do not show a model as selectable unless its route is configured and healthy.\n- A free default inference route is available without entering a key, subject to published shared capacity and quotas. Do not promise a particular third-party free model quota until verified.\n- Optional user-owned API credentials for supported providers (for example OpenAI-compatible endpoints and providers with documented APIs). Encrypt credentials server-side, display only masked status, scope them to the owner, allow revocation, and never send them to the browser after saving.\n- BYOK is an opt-in enhancement, not a signup prerequisite. If a user supplies a key, clearly state that the provider may bill them directly and require explicit confirmation before first use.\n- Users can switch provider/model per agent or task. Keep provider credentials separate from agent instructions and conversation history.\n- Never silently fall back from a free route to a user-paid route or from a user's selected provider to a different paid provider.\n\n## Target architecture

1. **Web client** — responsive browser application; Supabase Auth sign-in; agent list, chat, model picker, terminal, browser view, files, task timeline and quota meter.
2. **API/control plane** — stateless FastAPI service. Verify Supabase access tokens on every request. Derive the user ID only from the verified token; never trust a user ID supplied in request JSON.
3. **Postgres control plane** — Supabase Postgres for users, agents, conversations, tasks, events, model preferences and usage accounting. Every tenant-owned row has an owner ID and restrictive row-level security policies.
4. **Job queue and scheduler** — durable queued tasks, leases, retries, cancellation and scheduled wake-ups. A browser disconnect must not cancel a job.
5. **Agent runtime** — each active agent runs in its own isolated, short-lived sandbox/container with CPU, memory, process, disk, time and network limits. Never execute user/agent shell commands in the API process or in a shared host namespace.
6. **Persistent workspace** — per-agent durable storage mounted only into that agent's sandbox. Browser profiles and files are not shared between agents.
7. **Model gateway** — model/provider selector with a default no-cost route where capacity is available, strict per-user token/request budgets, timeouts and provider health checks. Paid providers remain optional and off by default.
8. **Observability and abuse controls** — per-user quotas, concurrency limits, audit events, sandbox cleanup, rate limits and operator alerts.

## Free-tier principles

- No payment card or paid API key required for the default path.
- Publish the quota before a user starts a task.
- Use fair queues and bounded concurrent work.
- Stop or pause work when a quota is exhausted; never silently switch to a paid provider.
- Idle sandboxes may hibernate. Persistent files and task state remain stored.
- Apply per-user storage, runtime, browser and model-token budgets.
- Keep an optional self-hosted mode for people who want to supply their own compute, but do not make that the default hosted experience.

## Security gates before public beta

- Authentication required on every private HTTP and WebSocket route.
- Every database query is tenant-scoped; database RLS is defense in depth.
- Agent IDs and workspace IDs are checked against the authenticated owner on every operation.
- Sandboxes are isolated from one another and from the control plane; no privileged Docker socket or host filesystem mounts.
- Outbound network access is controlled; metadata/private IP ranges and cloud credentials are blocked.
- Secrets are encrypted at rest and never placed in prompts, logs or browser-visible settings responses.
- Shell execution requires explicit policy and user approval for high-risk actions.
- Quota checks are atomic and enforced server-side.
- Automated tests prove cross-user access is denied for agents, files, browser sessions, messages, events, tasks and WebSockets.

## Delivery sequence

### Phase 1 — Tenant and identity foundation
Supabase Auth, verified API identity, Postgres schema, ownership constraints/RLS, user-owned agents, conversations and messages. Remove public access to legacy single-owner endpoints. Add cross-tenant security tests.

### Phase 2 — Durable task control plane
Persistent task queue, worker leases, retries, cancellation, event streaming and usage ledger. A restart must not lose queued or running task state.

### Phase 3 — Isolated agent computers
Sandbox provider abstraction, per-agent filesystem, browser profile and terminal. Enforce resource and network boundaries. Add sandbox lifecycle tests.

### Phase 4 — Model gateway and fair-use quotas
Model picker, provider capability registry, no-cost default route, per-user quotas, fair scheduling and transparent exhaustion states. Never fall back to paid inference without explicit opt-in.

### Phase 5 — Responsive product experience
Polished responsive desktop/mobile interface, onboarding, agent creation, model selection, live terminal/browser, files, memory, usage meter and account controls.

### Phase 6 — Deployment and operational verification
Deploy control plane and workers only to infrastructure with a verified free allowance and explicit no-billing safeguards. Verify public URL, sign-up, isolation, persistent jobs, sandbox lifecycle, quota enforcement and recovery from restarts before announcing availability.

## Non-goals

- Do not present the existing single-host Docker/Ollama setup as the hosted multi-user product.
- Do not promise unlimited free compute, unlimited inference or guaranteed always-on capacity.
- Do not run untrusted commands inside the API server process.
- Do not silently charge users or use paid inference when free capacity is exhausted.
- Do not expose the Supabase service-role key or sandbox credentials to the browser.
