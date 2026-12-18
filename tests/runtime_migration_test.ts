import { assert, assertStringIncludes } from "jsr:@std/assert@1.0.14";

Deno.test("Railway runtime migration provisions only additive SkySource infrastructure", async () => {
  const sql = await Deno.readTextFile("supabase/migrations/202612180003_skysource_railway_runtime.sql");
  for (const table of [
    "skysource_railway_connections",
    "skysource_agent_runtimes",
    "skysource_terminal_sessions",
    "skysource_oauth_states",
  ]) assertStringIncludes(sql, table);
  assertStringIncludes(sql, "checkpoint_name text");
  assertStringIncludes(sql, "add column if not exists deleted_at timestamptz");
  assertStringIncludes(sql, "checkpointed_at timestamptz");
  assertStringIncludes(sql, "checkpoint_pending boolean not null default false");
  assertStringIncludes(sql, "succeeded','completed','failed");
  assertStringIncludes(sql, "enable row level security");
  assertStringIncludes(sql, "auth.uid()");
  assertStringIncludes(sql, "pg_cron");
  assertStringIncludes(sql, "pg_net");
  assertStringIncludes(sql, "vault.create_secret");
  assertStringIncludes(sql, "skysource_encryption_key");
  assertStringIncludes(sql, "skysource_worker_secret");
  assertStringIncludes(sql, "cron.schedule");
  assertStringIncludes(sql, "/functions/v1/skysource-runtime/worker");
  assert(!/\b(drop|truncate)\\s+(table|schema)\b/i.test(sql), "Migration must not drop or truncate user data.");
  assert(!/\b(alter|drop|truncate)\s+table\s+public\.(?!skysource_)[a-z_]+/i.test(sql), "Migration may only alter SkySource tables.");
});


Deno.test("Runtime foreign keys have supporting indexes", async () => {
  const sql = await Deno.readTextFile("supabase/migrations/202612180004_skysource_runtime_fk_indexes.sql");
  for (const index of [
    "skysource_oauth_states_owner_idx",
    "skysource_railway_connections_credential_owner_idx",
    "skysource_agent_runtimes_workspace_owner_idx",
    "skysource_agent_runtimes_agent_workspace_owner_idx",
    "skysource_terminal_sessions_workspace_owner_idx",
    "skysource_terminal_sessions_agent_workspace_owner_idx",
    "skysource_terminal_sessions_runtime_workspace_owner_idx",
    "skysource_terminal_sessions_task_workspace_owner_idx",
  ]) assertStringIncludes(sql, index);
  assert(!/\\b(drop|truncate)\\s+(table|schema)\\b/i.test(sql), "Index migration must not remove user data.");
});


Deno.test("Runtime owner foreign key is indexed", async () => {
  const sql = await Deno.readTextFile("supabase/migrations/202612180005_skysource_runtime_owner_index.sql");
  assertStringIncludes(sql, "skysource_agent_runtimes_owner_idx");
  assertStringIncludes(sql, "on public.skysource_agent_runtimes(owner_id)");
});
