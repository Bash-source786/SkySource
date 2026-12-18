-- Add indexes for every composite and owner foreign key used by the runtime.
-- This migration is additive and touches only SkySource tables.

create index if not exists skysource_oauth_states_owner_idx
  on public.skysource_oauth_states(owner_id);

create index if not exists skysource_railway_connections_credential_owner_idx
  on public.skysource_railway_connections(credential_id, owner_id);

create index if not exists skysource_agent_runtimes_workspace_owner_idx
  on public.skysource_agent_runtimes(workspace_id, owner_id);
create index if not exists skysource_agent_runtimes_agent_workspace_owner_idx
  on public.skysource_agent_runtimes(agent_id, workspace_id, owner_id);

create index if not exists skysource_terminal_sessions_workspace_owner_idx
  on public.skysource_terminal_sessions(workspace_id, owner_id);
create index if not exists skysource_terminal_sessions_agent_workspace_owner_idx
  on public.skysource_terminal_sessions(agent_id, workspace_id, owner_id);
create index if not exists skysource_terminal_sessions_runtime_workspace_owner_idx
  on public.skysource_terminal_sessions(runtime_id, workspace_id, owner_id);
create index if not exists skysource_terminal_sessions_task_workspace_owner_idx
  on public.skysource_terminal_sessions(task_id, workspace_id, owner_id);
