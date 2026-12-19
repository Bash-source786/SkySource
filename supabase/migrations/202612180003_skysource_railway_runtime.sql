-- SkySource: Railway-backed isolated agent runtimes.
-- Additive only. All tables are prefixed skysource_ and do not touch BasePay data.

create extension if not exists pg_cron;
create extension if not exists pg_net;

create unique index if not exists skysource_provider_credentials_owner_provider_label_key
  on public.skysource_provider_credentials(owner_id, provider, label);

create table if not exists public.skysource_oauth_states (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  state_hash text not null unique,
  code_verifier text not null,
  return_origin text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.skysource_oauth_states enable row level security;
revoke all on public.skysource_oauth_states from anon, authenticated;
grant all on public.skysource_oauth_states to service_role;

create table if not exists public.skysource_railway_connections (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  credential_id uuid not null,
  railway_user_id text not null,
  railway_email text,
  project_id text,
  project_name text,
  environment_id text,
  environment_name text,
  scopes text[] not null default '{}',
  status text not null default 'connected'
    check (status in ('connected','needs_reauth','disconnected')),
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint skysource_railway_connections_credential_owner_fkey
    foreign key (credential_id, owner_id)
    references public.skysource_provider_credentials(id, owner_id) on delete cascade
);
alter table public.skysource_railway_connections enable row level security;
revoke all on public.skysource_railway_connections from anon, authenticated;
grant select on public.skysource_railway_connections to authenticated;
create policy skysource_railway_connections_owner_read
  on public.skysource_railway_connections for select to authenticated
  using (owner_id = (select auth.uid()));

create table if not exists public.skysource_agent_runtimes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null,
  agent_id uuid not null,
  project_id text not null,
  environment_id text not null,
  sandbox_id text,
  region text,
  status text not null default 'provisioning'
    check (status in ('provisioning','running','sleeping','destroying','destroyed','failed')),
  checkpoint_name text,
  checkpointed_at timestamptz,
  checkpoint_pending boolean not null default false,
  last_heartbeat_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint skysource_agent_runtimes_agent_owner_key unique(agent_id, owner_id),
  constraint skysource_agent_runtimes_id_workspace_owner_key unique(id, workspace_id, owner_id),
  constraint skysource_agent_runtimes_workspace_owner_fkey
    foreign key (workspace_id, owner_id)
    references public.skysource_workspaces(id, owner_id) on delete cascade,
  constraint skysource_agent_runtimes_agent_workspace_owner_fkey
    foreign key (agent_id, workspace_id, owner_id)
    references public.skysource_agents(id, workspace_id, owner_id) on delete cascade
);
alter table public.skysource_agent_runtimes enable row level security;
revoke all on public.skysource_agent_runtimes from anon, authenticated;
grant select on public.skysource_agent_runtimes to authenticated;
create policy skysource_agent_runtimes_owner_read
  on public.skysource_agent_runtimes for select to authenticated
  using (owner_id = (select auth.uid()));

alter table public.skysource_agents add column if not exists model_endpoint text;
alter table public.skysource_tasks
  add column if not exists model_endpoint text,
  add column if not exists runtime_id uuid,
  add column if not exists shell_session_name text,
  add column if not exists last_output_seq bigint not null default 0,
  add column if not exists agent_state jsonb not null default '{}'::jsonb,
  add column if not exists last_progress_at timestamptz,
  add column if not exists completed_at timestamptz,
  add column if not exists cancel_requested_at timestamptz,
  add column if not exists idempotency_key text;
create index if not exists skysource_tasks_queue_idx
  on public.skysource_tasks(status, run_after, created_at);
create index if not exists skysource_tasks_owner_updated_idx
  on public.skysource_tasks(owner_id, updated_at desc);
create unique index if not exists skysource_tasks_owner_idempotency_key
  on public.skysource_tasks(owner_id, idempotency_key)
  where idempotency_key is not null;

-- The worker and Studio use "completed" as the terminal success state.
alter table public.skysource_tasks
  drop constraint if exists skysource_tasks_status_check;
alter table public.skysource_tasks
  add constraint skysource_tasks_status_check
  check (status in ('queued','running','waiting_approval','succeeded','completed','failed','cancelled','paused'));


create table if not exists public.skysource_terminal_sessions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null,
  agent_id uuid not null,
  runtime_id uuid not null,
  task_id uuid,
  session_name text not null,
  cwd text not null default '/workspace',
  status text not null default 'running'
    check (status in ('running','exited','failed','killed','expired')),
  last_seq bigint not null default 0,
  last_input_at timestamptz not null default now(),
  last_sync_at timestamptz,
  exit_code integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ended_at timestamptz,
  constraint skysource_terminal_sessions_workspace_owner_fkey
    foreign key (workspace_id, owner_id)
    references public.skysource_workspaces(id, owner_id) on delete cascade,
  constraint skysource_terminal_sessions_agent_workspace_owner_fkey
    foreign key (agent_id, workspace_id, owner_id)
    references public.skysource_agents(id, workspace_id, owner_id) on delete cascade,
  constraint skysource_terminal_sessions_runtime_fkey
    foreign key (runtime_id, workspace_id, owner_id)
    references public.skysource_agent_runtimes(id, workspace_id, owner_id) on delete cascade,
  constraint skysource_terminal_sessions_task_fkey
    foreign key (task_id, workspace_id, owner_id)
    references public.skysource_tasks(id, workspace_id, owner_id) on delete cascade
);
alter table public.skysource_terminal_sessions enable row level security;
revoke all on public.skysource_terminal_sessions from anon, authenticated;
grant select on public.skysource_terminal_sessions to authenticated;
create policy skysource_terminal_sessions_owner_read
  on public.skysource_terminal_sessions for select to authenticated
  using (owner_id = (select auth.uid()));

create index if not exists skysource_terminal_sessions_owner_updated_idx
  on public.skysource_terminal_sessions(owner_id, updated_at desc);

-- Provider credentials and Railway OAuth tokens remain server-only.
revoke all on public.skysource_provider_credentials from anon, authenticated;



alter table public.skysource_files
  add column if not exists deleted_at timestamptz;
create index if not exists skysource_files_workspace_active_idx
  on public.skysource_files(workspace_id, path)
  where deleted_at is null;


create index if not exists skysource_agents_owner_idx on public.skysource_agents(owner_id);
create index if not exists skysource_agents_workspace_owner_idx on public.skysource_agents(workspace_id, owner_id);
create index if not exists skysource_conversations_agent_workspace_owner_idx on public.skysource_conversations(agent_id, workspace_id, owner_id);
create index if not exists skysource_conversations_owner_idx on public.skysource_conversations(owner_id);
create index if not exists skysource_conversations_workspace_owner_idx on public.skysource_conversations(workspace_id, owner_id);
create index if not exists skysource_files_workspace_owner_idx on public.skysource_files(workspace_id, owner_id);
create index if not exists skysource_memories_agent_workspace_owner_idx on public.skysource_memories(agent_id, workspace_id, owner_id);
create index if not exists skysource_memories_owner_idx on public.skysource_memories(owner_id);
create index if not exists skysource_messages_conversation_workspace_owner_idx on public.skysource_messages(conversation_id, workspace_id, owner_id);
create index if not exists skysource_messages_owner_idx on public.skysource_messages(owner_id);
create index if not exists skysource_provider_credentials_owner_idx on public.skysource_provider_credentials(owner_id);
create index if not exists skysource_task_events_owner_idx on public.skysource_task_events(owner_id);
create index if not exists skysource_task_events_task_workspace_owner_idx on public.skysource_task_events(task_id, workspace_id, owner_id);
create index if not exists skysource_task_events_workspace_owner_idx on public.skysource_task_events(workspace_id, owner_id);
create index if not exists skysource_tasks_agent_workspace_owner_idx on public.skysource_tasks(agent_id, workspace_id, owner_id);
create index if not exists skysource_tasks_conversation_workspace_owner_idx on public.skysource_tasks(conversation_id, workspace_id, owner_id);
create index if not exists skysource_tasks_workspace_owner_idx on public.skysource_tasks(workspace_id, owner_id);

create extension if not exists pgcrypto;

create index if not exists skysource_terminal_sessions_worker_idx
  on public.skysource_terminal_sessions(status, last_input_at);
create index if not exists skysource_terminal_sessions_agent_latest_idx
  on public.skysource_terminal_sessions(owner_id, agent_id, status, created_at desc);

-- Generate server-only secrets once. Railway OAuth client credentials are registered
-- lazily on first connect and stored in Vault by the Edge Function.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'skysource_encryption_key') then
    perform vault.create_secret(
      encode(gen_random_bytes(32), 'base64'),
      'skysource_encryption_key',
      'SkySource AES-256-GCM key for encrypted provider and Railway credentials'
    );
  end if;
  if not exists (select 1 from vault.secrets where name = 'skysource_worker_secret') then
    perform vault.create_secret(
      encode(gen_random_bytes(32), 'base64'),
      'skysource_worker_secret',
      'SkySource private cron-to-worker authentication secret'
    );
  end if;
end
$$;

-- A minute scheduler drives durable work. The Edge Function verifies the Vault
-- secret before processing any task; no service-role key is sent in the request.
select cron.unschedule(jobid)
from cron.job
where jobname = 'skysource-agent-worker';

select cron.schedule(
  'skysource-agent-worker',
  '* * * * *',
  $job$
    select net.http_post(
      url := 'https://vemddzmdagamlvbiorvq.supabase.co/functions/v1/skysource-runtime/worker',
      headers := jsonb_build_object(
        'content-type', 'application/json',
        'x-skysource-worker-secret',
        (select decrypted_secret from vault.decrypted_secrets where name = 'skysource_worker_secret' limit 1)
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
    );
  $job$
);
