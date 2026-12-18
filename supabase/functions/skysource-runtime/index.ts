import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { authenticate, corsHeaders, db, json, vaultSecret } from "./db.ts";
import { completeRailwayOAuth, ensureRailwayOAuthClient, startRailwayOAuth, railwayConnection, listRailwayProjects, selectRailwayEnvironment, disconnectRailway, destroyRuntime } from "./railway.ts";
import { saveProviderCredential, listProviderCredentials, deleteProviderCredential, ensureAgentRuntime, agentRuntimeStatus, startTerminalSession, pollTerminal, inputTerminal, killTerminal, startAgentTask, taskStatus, cancelAgentTask, runWorkerBatch, browserActionForUser, latestAgentTask, latestTerminalSession } from "./agent.ts";

function routeName(url: URL) {
  const parts = url.pathname.split("/").filter(Boolean);
  const index = parts.indexOf("skysource-runtime");
  return (index >= 0 ? parts.slice(index + 1) : parts).join("/");
}

async function readBody(req: Request): Promise<Record<string, unknown>> {
  const length = Number(req.headers.get("content-length") || 0);
  if (length > 1_000_000) throw new Error("Request body is too large.");
  const text = await req.text();
  if (text.length > 1_000_000) throw new Error("Request body is too large.");
  if (!text) return {};
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a JSON object.");
    return value;
  } catch {
    throw new Error("Request body must be valid JSON.");
  }
}

function withCors(response: Response, origin: string | null) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders(origin))) headers.set(key, value);
  headers.set("cache-control", "no-store");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message.slice(0, 500);
  return "The cloud runtime request failed.";
}

async function workerAuthorized(req: Request) {
  const expected = await vaultSecret("skysource_worker_secret");
  const provided = req.headers.get("x-skysource-worker-secret") || "";
  if (!provided || provided.length > 256) return false;
  const a = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(expected));
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(provided));
  const aa = new Uint8Array(a);
  const bb = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa[i] ^ bb[i];
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  const route = routeName(url);
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return withCors(new Response(null, { status: 204 }), origin);

  try {
    if (req.method === "GET" && route === "health") {
      const checks = await db().unsafe(`
        select
          to_regclass('public.skysource_agent_runtimes') is not null as schema_ready,
          to_regclass('public.skysource_terminal_sessions') is not null as terminal_ready,
          exists(select 1 from cron.job where jobname='skysource-agent-worker') as worker_scheduled,
          exists(select 1 from vault.decrypted_secrets where name='skysource_encryption_key') as encryption_key_ready,
          exists(select 1 from vault.decrypted_secrets where name='skysource_worker_secret') as worker_secret_ready,
          exists(select 1 from pg_constraint where conrelid='public.skysource_tasks'::regclass and conname='skysource_tasks_status_check' and pg_get_constraintdef(oid) like '%completed%') as task_state_ready,
          (select count(*)=2 from pg_attribute where attrelid in ('public.skysource_task_events'::regclass,'public.skysource_usage_ledger'::regclass) and attname='id' and attidentity in ('a','d')) as generated_ids_ready,
          (exists(select 1 from pg_policies where schemaname='public' and tablename='skysource_oauth_states' and policyname='skysource_oauth_states_deny_client_access')
            and exists(select 1 from pg_policies where schemaname='public' and tablename='skysource_provider_credentials' and policyname='skysource_provider_credentials_deny_client_access')
            and not has_table_privilege('anon','public.skysource_oauth_states','select')
            and not has_table_privilege('authenticated','public.skysource_oauth_states','select')
            and not has_table_privilege('anon','public.skysource_provider_credentials','select')
            and not has_table_privilege('authenticated','public.skysource_provider_credentials','select')) as server_only_ready
      `);
      const check = checks[0] || {};
      const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
      const publishableKey = Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ||
        (() => {
          const raw = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
          if (!raw) return Deno.env.get("SUPABASE_ANON_KEY") || "";
          try { return JSON.parse(raw).default || ""; } catch { return ""; }
        })();
      const authResponse = await fetch(supabaseUrl + "/auth/v1/settings", { headers: { apikey: publishableKey } });
      if (!authResponse.ok) throw new Error("Could not verify public signup settings.");
      const authSettings = await authResponse.json();
      const authSignupEnabled = authSettings.disable_signup !== true;
      const emailProviderEnabled = authSettings.external?.email !== false;
      const emailConfirmationRequired = authSettings.mailer_autoconfirm !== true;
      const socialProviders = Object.entries(authSettings.external || {})
        .filter(([name, enabled]) => enabled === true && name !== "email" && name !== "phone")
        .map(([name]) => name);
      const ready = Boolean(check.schema_ready && check.terminal_ready && check.worker_scheduled &&
        check.encryption_key_ready && check.worker_secret_ready && check.task_state_ready &&
        check.generated_ids_ready && check.server_only_ready && authSignupEnabled && emailProviderEnabled);
      return withCors(json({
        ok: ready,
        service: "skysource-runtime",
        oauthRegistration: "automatic-on-first-connect",
        databaseConfigured: true,
        schemaReady: Boolean(check.schema_ready && check.terminal_ready),
        workerScheduled: Boolean(check.worker_scheduled),
        vaultReady: Boolean(check.encryption_key_ready && check.worker_secret_ready),
        taskStateReady: Boolean(check.task_state_ready),
        generatedIdsReady: Boolean(check.generated_ids_ready),
        serverOnlyReady: Boolean(check.server_only_ready),
        authSignupEnabled,
        emailProviderEnabled,
        emailConfirmationRequired,
        socialProviders,
      }, ready ? 200 : 503), origin);
    }

    if (req.method === "GET" && route === "railway/callback") {
      return await completeRailwayOAuth(url);
    }

    if (req.method === "POST" && route === "worker/oauth-check") {
      if (!await workerAuthorized(req)) return json({ error: "Unauthorized worker request." }, 401);
      const result = await ensureRailwayOAuthClient();
      return json({ ok: true, registered: true, ...result });
    }

    if (req.method === "POST" && route === "worker") {
      if (!await workerAuthorized(req)) return json({ error: "Unauthorized worker request." }, 401);
      const result = await runWorkerBatch();
      return json({ ok: true, ...result });
    }

    const user = await authenticate(req);
    const input = req.method === "POST" ? await readBody(req) : {};

    if (req.method === "POST" && route === "railway/start") {
      return withCors(json(await startRailwayOAuth(user.id)), origin);
    }
    if (req.method === "GET" && route === "railway/connection") {
      return withCors(json({ connection: await railwayConnection(user.id) }), origin);
    }
    if (req.method === "GET" && route === "railway/projects") {
      return withCors(json({ projects: await listRailwayProjects(user.id) }), origin);
    }
    if (req.method === "POST" && route === "railway/select") {
      return withCors(json(await selectRailwayEnvironment(user.id, String(input.projectId || ""), String(input.environmentId || ""))), origin);
    }
    if (req.method === "POST" && route === "railway/disconnect") {
      return withCors(json(await disconnectRailway(user.id)), origin);
    }

    if (req.method === "POST" && route === "credentials/save") {
      return withCors(json(await saveProviderCredential(user.id, String(input.provider || ""), String(input.apiKey || ""), input.endpoint ? String(input.endpoint) : undefined)), origin);
    }
    if (req.method === "GET" && route === "credentials/list") {
      return withCors(json({ credentials: await listProviderCredentials(user.id) }), origin);
    }
    if (req.method === "POST" && route === "credentials/delete") {
      return withCors(json(await deleteProviderCredential(user.id, String(input.provider || ""))), origin);
    }

    if (req.method === "POST" && route === "runtime/ensure") {
      return withCors(json(await ensureAgentRuntime(user.id, String(input.workspaceId || ""), String(input.agentId || ""))), origin);
    }
    if (req.method === "GET" && route === "runtime/status") {
      return withCors(json({ runtime: await agentRuntimeStatus(user.id, String(url.searchParams.get("agentId") || "")) }), origin);
    }
    if (req.method === "POST" && route === "runtime/destroy") {
      return withCors(json(await destroyRuntime(user.id, String(input.runtimeId || ""))), origin);
    }

    if (req.method === "GET" && route === "terminal/latest") {
      return withCors(json({ terminal: await latestTerminalSession(user.id, String(url.searchParams.get("agentId") || "")) }), origin);
    }
    if (req.method === "POST" && route === "terminal/start") {
      return withCors(json(await startTerminalSession(user.id, input)), origin);
    }
    if (req.method === "POST" && route === "terminal/poll") {
      return withCors(json(await pollTerminal(user.id, String(input.terminalId || ""))), origin);
    }
    if (req.method === "POST" && route === "terminal/input") {
      return withCors(json(await inputTerminal(user.id, String(input.terminalId || ""), String(input.input || ""), Boolean(input.close))), origin);
    }
    if (req.method === "POST" && route === "terminal/kill") {
      return withCors(json(await killTerminal(user.id, String(input.terminalId || ""))), origin);
    }
    if (req.method === "POST" && route === "browser/action") {
      return withCors(json(await browserActionForUser(user.id, input)), origin);
    }

    if (req.method === "GET" && route === "agent/latest") {
      return withCors(json({ task: await latestAgentTask(user.id, String(url.searchParams.get("agentId") || "")) }), origin);
    }
    if (req.method === "POST" && route === "agent/start") {
      return withCors(json(await startAgentTask(user.id, input)), origin);
    }
    if (req.method === "POST" && route === "agent/status") {
      return withCors(json(await taskStatus(user.id, String(input.taskId || ""), Number(input.after || 0))), origin);
    }
    if (req.method === "POST" && route === "agent/cancel") {
      return withCors(json(await cancelAgentTask(user.id, String(input.taskId || ""))), origin);
    }

    return withCors(json({ error: "Unknown cloud runtime route." }, 404), origin);
  } catch (error) {
    if (error instanceof Response) return withCors(error, origin);
    const message = errorMessage(error);
    const status = message.includes("not configured") || message.includes("unavailable") ? 503 : 400;
    return withCors(json({ error: message }, status), origin);
  }
});
