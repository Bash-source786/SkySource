-- Remove Supabase project-wide default anon grants from SkySource tables.
-- All tenant access is authenticated and then narrowed by owner-scoped RLS.
revoke all on table
  public.skysource_workspaces,
  public.skysource_agents,
  public.skysource_conversations,
  public.skysource_messages,
  public.skysource_files,
  public.skysource_tasks,
  public.skysource_task_events,
  public.skysource_memories,
  public.skysource_usage_ledger,
  public.skysource_provider_credentials
from anon;

-- These records are never read or written directly by a browser client.
revoke all on table public.skysource_provider_credentials from authenticated;

-- Worker/ledger tables are read-only to signed-in users.
revoke insert, update, delete, truncate, references, trigger on table
  public.skysource_tasks,
  public.skysource_task_events,
  public.skysource_usage_ledger
from authenticated;

-- Identity sequences are not client APIs.
revoke all on sequence
  public.skysource_task_events_id_seq,
  public.skysource_usage_ledger_id_seq
from anon, authenticated;

grant select, insert, update, delete on
  public.skysource_workspaces,
  public.skysource_agents,
  public.skysource_conversations,
  public.skysource_messages,
  public.skysource_files,
  public.skysource_memories
to authenticated;

grant select on
  public.skysource_tasks,
  public.skysource_task_events,
  public.skysource_usage_ledger
to authenticated;
