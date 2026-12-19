## SkySource Studio

A responsive, multi-agent coding workspace for desktop, tablet and mobile browsers.

### Product capabilities

- Multiple named agents with separate projects, conversations, role instructions, model preferences and persistent memory.
- Supabase email/password accounts with owner-scoped cloud workspaces and cross-device file sync.
- File sync merges remote additions, propagates explicit deletions and preserves both versions when concurrent edits conflict.
- Per-agent Railway Linux sandboxes with isolated networking, a real terminal and a Playwright browser.
- Durable background agent tasks. Closing the Studio tab does not cancel a queued or running task.
- Agent computers are checkpointed. When an idle sandbox is destroyed, SkySource can recreate it from the latest named checkpoint; project files are also synchronized to Supabase.
- OpenRouter and other OpenAI-compatible model providers. Provider credentials are encrypted server-side with AES-256-GCM and stored in Supabase Vault; credentials are never passed into the sandbox.
- Live HTML/CSS/JavaScript preview in a sandboxed iframe, project export and individual file downloads.

### Cloud computer lifecycle

Each agent gets its own Railway sandbox in the project and environment selected by its owner. The sandbox uses isolated networking, 2 vCPU and 2 GB memory. On Railway Free/Trial, Railway destroys an idle sandbox after five minutes. An open terminal is kept alive for up to 15 minutes after the last input, then stopped and checkpointed. SkySource restores a new sandbox from its latest checkpoint and Supabase file sync. SkySource checkpoints the full filesystem and browser profile after agent work and terminal/browser activity. A restored sandbox keeps files, installed packages and browser profile, but does not resume an old running process or terminal session.

Railway Free and Trial plans have a finite 1,000-checkpoint allowance per environment. SkySource manages up to eight checkpoints per connected Railway account and environment and only evicts that account's oldest inactive checkpoint. Active computers are capped at eight per Railway project/environment across all SkySource accounts; additional agent tasks wait for capacity rather than failing. Project text files are separately synced to Supabase, so losing a full checkpoint does not remove the project source. Railway quotas, free credits and feature availability are controlled by Railway, not SkySource.

### Required account setup

- Supabase Auth Redirect URLs must include https://skysource-studio-live.onrender.com/**. Do not change the shared Supabase Site URL.
- Email confirmation is enabled in the linked Supabase Auth project. Configure custom SMTP for public sign-up emails; otherwise the default Supabase mailer only delivers to project-team addresses.
- The SkySource Edge Function and runtime migration must be deployed/applied to the linked Supabase project.
- Connect Railway in Studio Settings, authorize access to the project you want to use and select its environment.
- Use a Railway free workspace with no payment method or paid overage if you require a strict £0 spend. SkySource does not control Railway billing and cannot set a provider-side spending cap. It never silently upgrades or falls back to a paid runtime.
- AI inference is provided by the model provider. Add a provider key in Settings. The key is encrypted by SkySource and used by the server-side agent worker; model-provider usage may still be billable.

### Runtime and security boundaries

The browser never receives a Railway OAuth token, Railway project token, Supabase service-role key, worker secret or encryption key. Railway OAuth client registration is automatic on first connection; per-user refresh tokens are encrypted in Vault. The worker is invoked by a pg_cron schedule and requires a separate Vault-backed secret. Sandboxes do not receive provider keys and are not connected to the Railway private network.

Anonymous projects remain in the current browser. Sign in to sync projects across devices. For the deployment checklist and current integration requirements, see [CLOUD_SETUP.md](./CLOUD_SETUP.md).

### Local development

Serve the studio directory over HTTP with a static server. The Supabase Edge Function source and migration are under ../supabase/functions/skysource-runtime/ and ../supabase/migrations/.
