-- Explicitly deny all browser roles access to server-only secrets and OAuth state.
-- The Edge Function uses the service role and remains able to read/write these tables.
create policy skysource_oauth_states_deny_client_access
  on public.skysource_oauth_states
  for all to anon, authenticated
  using (false)
  with check (false);

create policy skysource_provider_credentials_deny_client_access
  on public.skysource_provider_credentials
  for all to anon, authenticated
  using (false)
  with check (false);
