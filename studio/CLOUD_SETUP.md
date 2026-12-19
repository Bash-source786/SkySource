# SkySource cloud runtime setup

SkySource uses Supabase for account identity, encrypted credentials, durable project data and the scheduled worker queue. Railway supplies isolated per-agent Linux sandboxes. Render serves the public Studio website.

## What the cloud runtime provides

- Email/password accounts and owner-scoped projects.
- Per-agent Linux sandboxes with terminal and Playwright browser access.
- Durable agent tasks processed by a scheduled Edge Function worker.
- Full filesystem checkpoints with automatic restore after sandbox expiry.
- Project text files synchronized to Supabase, including deletion tombstones and conflict copies when devices edit the same file concurrently.
- Server-side model calls. Provider keys are encrypted with AES-256-GCM and stored in Supabase Vault; they are never passed to Railway sandboxes or the browser.

## Supabase setup

The existing multi-tenant and client-grant migrations are already applied to the linked project:

1. supabase/migrations/202612180001_skysource_multitenant.sql
2. supabase/migrations/202612180002_skysource_restrict_client_grants.sql

The Railway runtime migration is:

3. supabase/migrations/202612180003_skysource_railway_runtime.sql
4. supabase/migrations/202612180004_skysource_runtime_fk_indexes.sql
5. supabase/migrations/202612180005_skysource_runtime_owner_index.sql
6. supabase/migrations/202612180006_skysource_runtime_identity_sequences.sql
7. supabase/migrations/202612180007_skysource_server_only_rls.sql

They add only SkySource-specific columns, indexes and tables; enable pg_cron and pg_net; generate the server encryption and worker secrets in Vault; schedule the worker once per minute; index all runtime foreign keys; give task events and usage records generated IDs; and explicitly deny browser roles access to OAuth state and provider credentials. They do not alter BasePay tables, profiles or shared authentication settings.

The Edge Function source is in supabase/functions/skysource-runtime/. Deploy it with JWT verification disabled because it performs its own Supabase Auth user validation and uses a separate Vault-backed secret for the scheduled worker. The browser receives only the Supabase publishable key. SUPABASE_DB_URL, SUPABASE_URL and the publishable-key environment values are supplied by the Supabase Edge Runtime.

## Supabase email confirmation

In Supabase Dashboard → Authentication → URL Configuration, add:

https://skysource-studio-live.onrender.com/**

to the Redirect URLs allow-list. Do not change the project-wide Site URL because the same Supabase project is used by BasePay. SkySource sends the current site origin as the per-sign-up email confirmation redirect. Keep email signups enabled for open registration. If email confirmation is required, configure custom SMTP before opening registration to the public: Supabase's default mailer only delivers to project-team addresses. Enabling `mailer_autoconfirm` avoids confirmation emails but changes the verification model for every app sharing this Supabase project.

## Railway connection

Railway OAuth client registration is automatic on the first connection. The server stores the confidential OAuth client credentials in Supabase Vault. Each user's refresh token is separately encrypted with the SkySource AES-256-GCM key and stored in the owner-scoped provider credentials table. Users do not need to create an OAuth application or paste a Railway token into SkySource.

1. Railway Sandboxes require the connected Railway account to have Sandboxes enabled through Priority Boarding. Priority Boarding is an account-level opt-in to Railway beta features; every end user who connects their own Railway account must have access. If the feature is unavailable, SkySource cannot create a remote computer for that account. The account owner authorizes the specific project or projects SkySource may use.
2. Sign in to SkySource and choose Connect Railway in Settings.
3. Authorize the requested project access, then choose the Railway project and environment that should host the agent computers.

Each agent receives a separate sandbox. Sandboxes use isolated networking and are not attached to the Railway private network. The sandbox never receives Railway OAuth tokens, model-provider keys or Supabase credentials.

## Free usage and persistence

SkySource requests 2 vCPU and 2 GB memory per sandbox. On Railway Free/Trial workspaces, Railway automatically destroys an idle sandbox after five minutes. An open terminal session is deliberately kept alive for up to 15 minutes after the last input, then stopped and checkpointed. SkySource saves project files in Supabase and checkpoints the full filesystem and browser profile; the next action provisions a fresh sandbox from the latest checkpoint. A running command remains attached to its session while the sandbox is active, but an old process or terminal session is not resumed after the sandbox is destroyed. Project text files are separately synchronized to Supabase.

Railway Free and Trial plans have a finite 1,000-checkpoint allowance per environment. SkySource keeps up to eight agent checkpoints per connected Railway account and environment, and only evicts that account's oldest inactive checkpoint when required. There is no arbitrary SkySource registration cap. SkySource caps active computers at eight per Railway project/environment across all SkySource accounts and queues additional agent work until capacity is free; compute, checkpoint and model-provider limits still apply.

SkySource does not control Railway billing and cannot set a provider-side spending cap through the available integration. For a strict £0 limit, use a Railway free workspace with no payment method or paid overage enabled. SkySource never silently upgrades a plan or falls back to paid compute. AI inference is billed or rate-limited according to the selected model provider; add a provider key in Settings and review that provider's terms.

## Operational checks

- GET the Edge Function health route to confirm the deployment and required runtime environment variables.
- Confirm the pg_cron job named skysource-agent-worker exists and that pg_net requests succeed.
- Check Edge Function logs for worker failures and OAuth registration errors.
- Confirm a sandbox can be created, used, checkpointed, destroyed and restored before announcing the runtime as live.
- Verify sign-up confirmation, a second-device sign-in, terminal use, browser automation, agent continuation after closing the tab, cancellation and file conflict handling.
