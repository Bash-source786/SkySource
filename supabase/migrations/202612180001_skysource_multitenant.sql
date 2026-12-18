-- SkySource multi-tenant control-plane schema.
-- Authenticated browser workspaces with strict owner-scoped row-level security.
-- Existing BasePay tables are intentionally untouched.

create extension if not exists pgcrypto;

create table if not exists public.skysource_workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);

create table if not exists public.skysource_agents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  instructions text not null default '',
  model_provider text,
  model_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, workspace_id, owner_id),
  foreign key (workspace_id, owner_id)
    references public.skysource_workspaces(id, owner_id) on delete cascade
);

create table if not exists public.skysource_conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  agent_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New conversation',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, workspace_id, owner_id),
  foreign key (workspace_id, owner_id)
    references public.skysource_workspaces(id, owner_id) on delete cascade,
  foreign key (agent_id, workspace_id, owner_id)
    references public.skysource_agents(id, workspace_id, owner_id) on delete cascade
);

create table if not exists public.skysource_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null,
  workspace_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system', 'tool')),
  content text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  foreign key (conversation_id, workspace_id, owner_id)
    references public.skysource_conversations(id, workspace_id, owner_id) on delete cascade
);

create table if not exists public.skysource_files (
  workspace_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  path text not null check (char_length(path) between 1 and 240),
  content text not null default '',
  updated_at timestamptz not null default now(),
  primary key (workspace_id, path),
  foreign key (workspace_id, owner_id)
    references public.skysource_workspaces(id, owner_id) on delete cascade
);

create table if not exists public.skysource_tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  agent_id uuid not null,
  conversation_id uuid,
  owner_id uuid not null references auth.users(id) on delete cascade,
  prompt text not null,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'waiting_approval', 'succeeded', 'failed', 'cancelled', 'paused')),
  model_provider text,
  model_name text,
  attempts integer not null default 0 check (attempts >= 0),
  run_after timestamptz not null default now(),
  lease_until timestamptz,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, workspace_id, owner_id),
  foreign key (workspace_id, owner_id)
    references public.skysource_workspaces(id, owner_id) on delete cascade,
  foreign key (agent_id, workspace_id, owner_id)
    references public.skysource_agents(id, workspace_id, owner_id) on delete cascade,
  foreign key (conversation_id, workspace_id, owner_id)
    references public.skysource_conversations(id, workspace_id, owner_id) on delete cascade
);

create table if not exists public.skysource_task_events (
  id bigint generated always as identity primary key,
  task_id uuid not null,
  workspace_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (char_length(event_type) between 1 and 80),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  foreign key (task_id, workspace_id, owner_id)
    references public.skysource_tasks(id, workspace_id, owner_id) on delete cascade,
  foreign key (workspace_id, owner_id)
    references public.skysource_workspaces(id, owner_id) on delete cascade
);

create table if not exists public.skysource_memories (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  agent_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  content text not null check (char_length(content) between 1 and 10000),
  created_at timestamptz not null default now(),
  foreign key (agent_id, workspace_id, owner_id)
    references public.skysource_agents(id, workspace_id, owner_id) on delete cascade
);

create table if not exists public.skysource_usage_ledger (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  metric text not null check (metric in ('model_tokens', 'runtime_seconds', 'browser_minutes', 'storage_bytes', 'task_count')),
  quantity bigint not null check (quantity >= 0),
  idempotency_key text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (owner_id, idempotency_key)
);

-- Provider credentials are ciphertext only. Encryption/decryption happens in
-- the trusted API using a server-side key that is never stored in this table.
create table if not exists public.skysource_provider_credentials (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (char_length(provider) between 1 and 80),
  label text not null default '',
  ciphertext text not null,
  encryption_key_version text not null,
  masked_hint text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);

create index if not exists skysource_workspaces_owner_created
  on public.skysource_workspaces(owner_id, created_at desc);
create index if not exists skysource_agents_workspace_created
  on public.skysource_agents(workspace_id, created_at);
create index if not exists skysource_conversations_workspace_updated
  on public.skysource_conversations(workspace_id, updated_at desc);
create index if not exists skysource_messages_conversation_created
  on public.skysource_messages(conversation_id, created_at);
create index if not exists skysource_files_owner_updated on public.skysource_files(owner_id, updated_at desc);
create index if not exists skysource_tasks_queue
  on public.skysource_tasks(status, run_after, created_at)
  where status in ('queued', 'paused');
create index if not exists skysource_tasks_owner_created
  on public.skysource_tasks(owner_id, created_at desc);
create index if not exists skysource_events_task_created
  on public.skysource_task_events(task_id, created_at);
create index if not exists skysource_memories_agent_created
  on public.skysource_memories(agent_id, created_at desc);
create index if not exists skysource_usage_owner_created
  on public.skysource_usage_ledger(owner_id, created_at desc);

alter table public.skysource_workspaces enable row level security;
alter table public.skysource_agents enable row level security;
alter table public.skysource_conversations enable row level security;
alter table public.skysource_messages enable row level security;
alter table public.skysource_files enable row level security;
alter table public.skysource_tasks enable row level security;
alter table public.skysource_task_events enable row level security;
alter table public.skysource_memories enable row level security;
alter table public.skysource_usage_ledger enable row level security;
alter table public.skysource_provider_credentials enable row level security;

-- Owner-scoped policies. Cross-tenant references are additionally prevented
-- by composite foreign keys that include owner_id. The client cannot forge
-- worker events, task status, usage records or credential ciphertext.
do $$
declare t text;
begin
  foreach t in array array[
    'skysource_workspaces',
    'skysource_agents',
    'skysource_conversations',
    'skysource_messages',
    'skysource_files',
    'skysource_tasks',
    'skysource_task_events',
    'skysource_memories',
    'skysource_usage_ledger',
    'skysource_provider_credentials'
  ] loop
    execute format('drop policy if exists %I on public.%I', t || '_owner_all', t);
  end loop;
end $$;

create policy skysource_workspaces_owner_all on public.skysource_workspaces
  for all to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy skysource_agents_owner_all on public.skysource_agents
  for all to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy skysource_conversations_owner_all on public.skysource_conversations
  for all to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy skysource_messages_owner_all on public.skysource_messages
  for all to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy skysource_files_owner_all on public.skysource_files
  for all to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy skysource_tasks_owner_read on public.skysource_tasks
  for select to authenticated using (owner_id = (select auth.uid()));
create policy skysource_task_events_owner_read on public.skysource_task_events
  for select to authenticated using (owner_id = (select auth.uid()));
create policy skysource_memories_owner_all on public.skysource_memories
  for all to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy skysource_usage_owner_read on public.skysource_usage_ledger
  for select to authenticated using (owner_id = (select auth.uid()));
-- Provider credentials are accessed only through the authenticated API after
-- server-side authorization and encryption/decryption. No direct client policy.

grant select, insert, update, delete on
  public.skysource_workspaces,
  public.skysource_agents,
  public.skysource_conversations,
  public.skysource_files,
  public.skysource_messages,
  public.skysource_memories
to authenticated;
grant select on
  public.skysource_tasks,
  public.skysource_task_events,
  public.skysource_usage_ledger
to authenticated;

