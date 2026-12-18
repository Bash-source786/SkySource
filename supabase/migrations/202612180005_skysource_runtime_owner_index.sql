-- Cover the owner_id cascade foreign key on agent runtimes.
create index if not exists skysource_agent_runtimes_owner_idx
  on public.skysource_agent_runtimes(owner_id);
