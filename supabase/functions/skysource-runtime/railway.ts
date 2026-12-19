import { Sandbox } from "npm:railway@3.22.0";
import { db, decryptJson, encryptJson, randomToken } from "./db.ts";

const RAILWAY_GRAPHQL = "https://backboard.railway.com/graphql/v2";
const RAILWAY_OAUTH = "https://backboard.railway.com/oauth";
const APP_ORIGIN = "https://skysource-studio-live.onrender.com";

async function oauthConfig() {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  if (!supabaseUrl) throw new Error("SUPABASE_URL is unavailable.");
  const redirectUri = supabaseUrl + "/functions/v1/skysource-runtime/railway/callback";
  const envClientId = Deno.env.get("RAILWAY_OAUTH_CLIENT_ID");
  const envClientSecret = Deno.env.get("RAILWAY_OAUTH_CLIENT_SECRET");
  if (envClientId && envClientSecret) return { clientId: envClientId, clientSecret: envClientSecret, redirectUri };

  return await db().begin(async (tx) => {
    await tx.unsafe("select pg_advisory_xact_lock(hashtext($1))", ["skysource-railway-oauth-registration"]);
    const rows = await tx.unsafe(
      "select name,decrypted_secret from vault.decrypted_secrets where name in ('skysource_railway_oauth_client_id','skysource_railway_oauth_client_secret')",
    );
    const saved = new Map(rows.map((row: any) => [String(row.name), String(row.decrypted_secret)]));
    const clientId = saved.get("skysource_railway_oauth_client_id");
    const clientSecret = saved.get("skysource_railway_oauth_client_secret");
    if (clientId && clientSecret) return { clientId, clientSecret, redirectUri };

    const response = await fetch("https://backboard.railway.com/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        client_name: "SkySource",
        client_uri: APP_ORIGIN,
        logo_uri: APP_ORIGIN + "/skysource-mark.svg",
        application_type: "web",
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "client_secret_basic",
        scope: "openid email profile offline_access workspace:member project:member",
      }),
      signal: AbortSignal.timeout(20000),
      redirect: "error",
    });
    const registration = await response.json().catch(() => ({}));
    if (!response.ok || !registration.client_id || !registration.client_secret) {
      const detail = String(registration.error_description || registration.error || registration.message || "Railway did not return confidential client credentials.");
      throw new Error("Could not register the SkySource Railway OAuth client (" + response.status + "): " + detail.slice(0, 240));
    }
    await tx.unsafe("select vault.create_secret($1,$2,$3)", [
      String(registration.client_id),
      "skysource_railway_oauth_client_id",
      "SkySource Railway OAuth client ID (dynamic registration)",
    ]);
    await tx.unsafe("select vault.create_secret($1,$2,$3)", [
      String(registration.client_secret),
      "skysource_railway_oauth_client_secret",
      "SkySource Railway OAuth client secret (dynamic registration)",
    ]);
    if (registration.registration_access_token) {
      await tx.unsafe("select vault.create_secret($1,$2,$3)", [
        String(registration.registration_access_token),
        "skysource_railway_oauth_registration_token",
        "SkySource Railway OAuth dynamic client registration management token",
      ]);
    }
    if (registration.registration_client_uri) {
      await tx.unsafe("select vault.create_secret($1,$2,$3)", [
        String(registration.registration_client_uri),
        "skysource_railway_oauth_registration_uri",
        "SkySource Railway OAuth dynamic client registration management URI",
      ]);
    }
    return { clientId: String(registration.client_id), clientSecret: String(registration.client_secret), redirectUri };
  });
}

async function tokenRequest(body: Record<string, string>) {
  const config = await oauthConfig();
  const response = await fetch(RAILWAY_OAUTH + "/token", {
    method: "POST",
    headers: {
      authorization: "Basic " + btoa(config.clientId + ":" + config.clientSecret),
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(body),
    redirect: "error",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    throw new Error("Railway token exchange failed (" + response.status + "): " + String(data.error_description || data.error || "unknown error").slice(0, 180));
  }
  return data;
}

async function railwayGraphQL(accessToken: string, query: string, variables?: Record<string, unknown>) {
  const response = await fetch(RAILWAY_GRAPHQL, {
    method: "POST",
    headers: { authorization: "Bearer " + accessToken, "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
    redirect: "error",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.errors?.length) {
    const message = data.errors?.map((e: { message?: string }) => e.message).join("; ") || "Railway API returned " + response.status;
    throw new Error(message.slice(0, 400));
  }
  return data.data;
}

export async function startRailwayOAuth(ownerId: string) {
  const config = await oauthConfig();
  const state = randomToken(32);
  const verifier = randomToken(48);
  const challengeBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(challengeBytes)))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(state));
  const stateHash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  await db().unsafe("delete from public.skysource_oauth_states where expires_at < now()");
  await db().unsafe(
    "insert into public.skysource_oauth_states(owner_id,state_hash,code_verifier,return_origin,expires_at) values($1,$2,$3,$4,now()+interval '10 minutes')",
    [ownerId, stateHash, verifier, APP_ORIGIN],
  );
  const url = new URL(RAILWAY_OAUTH + "/auth");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", "openid email profile offline_access project:member");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("prompt", "consent");
  return { authorizationUrl: url.toString(), redirectUri: config.redirectUri };
}

export async function completeRailwayOAuth(url: URL): Promise<Response> {
  const state = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code") || "";
  const error = url.searchParams.get("error");
  const fail = (reason: string) => Response.redirect(APP_ORIGIN + "/?railway=error&reason=" + encodeURIComponent(reason.slice(0, 140)), 302);
  if (error) return fail(url.searchParams.get("error_description") || error);
  if (!state || !code) return fail("The Railway authorization response was incomplete.");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(state));
  const stateHash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const states = await db().unsafe(
    "select id,owner_id,code_verifier,return_origin from public.skysource_oauth_states where state_hash=$1 and expires_at > now() limit 1",
    [stateHash],
  );
  if (!states.length) return fail("This connection request expired. Start again from SkySource.");
  const stateRow = states[0];
  await db().unsafe("delete from public.skysource_oauth_states where id=$1", [stateRow.id]);
  try {
    const config = await oauthConfig();
    const tokens = await tokenRequest({
      grant_type: "authorization_code",
      code,
      redirect_uri: config.redirectUri,
      code_verifier: String(stateRow.code_verifier),
    });
    if (!tokens.refresh_token) throw new Error("Railway did not issue a refresh token. Reconnect and approve offline access.");
    const profileResponse = await fetch(RAILWAY_OAUTH + "/me", {
      headers: { authorization: "Bearer " + tokens.access_token },
      redirect: "error",
    });
    const profile = await profileResponse.json().catch(() => ({}));
    if (!profileResponse.ok || !profile.sub) throw new Error("Could not verify the Railway account.");
    const credential = {
      access_token: String(tokens.access_token),
      refresh_token: String(tokens.refresh_token),
      expires_at: Date.now() + Number(tokens.expires_in || 3600) * 1000,
      scope: String(tokens.scope || ""),
      token_type: String(tokens.token_type || "Bearer"),
    };
    const ciphertext = await encryptJson(credential);
    const rows = await db().unsafe(
      "insert into public.skysource_provider_credentials (owner_id,provider,label,ciphertext,encryption_key_version,masked_hint) values($1,'railway','oauth',$2,'v1',$3) on conflict(owner_id,provider,label) do update set ciphertext=excluded.ciphertext,encryption_key_version='v1',masked_hint=excluded.masked_hint,updated_at=now() returning id",
      [stateRow.owner_id, ciphertext, String(profile.email || "Connected").slice(0, 120)],
    );
    await db().unsafe(
      "insert into public.skysource_railway_connections (owner_id,credential_id,railway_user_id,railway_email,scopes,status,connected_at,updated_at) values($1,$2,$3,$4,$5,'connected',now(),now()) on conflict(owner_id) do update set credential_id=excluded.credential_id,railway_user_id=excluded.railway_user_id,railway_email=excluded.railway_email,scopes=excluded.scopes,status='connected',connected_at=now(),updated_at=now()",
      [stateRow.owner_id, rows[0].id, String(profile.sub), profile.email || null, String(tokens.scope || "").split(" ").filter(Boolean)],
    );
    return Response.redirect(String(stateRow.return_origin || APP_ORIGIN) + "/?railway=connected", 302);
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Railway connection failed.");
  }
}

async function storedCredential(ownerId: string) {
  const rows = await db().unsafe(
    "select id,ciphertext from public.skysource_provider_credentials where owner_id=$1 and provider='railway' and label='oauth' limit 1",
    [ownerId],
  );
  if (!rows.length) throw new Error("Connect a Railway account before starting a cloud computer.");
  return { id: String(rows[0].id), data: await decryptJson<Record<string, unknown>>(String(rows[0].ciphertext)) };
}

async function refreshCredential(ownerId: string, stored: { id: string; data: Record<string, unknown> }) {
  const refresh = String(stored.data.refresh_token || "");
  if (!refresh) throw new Error("Railway authorization expired. Reconnect your Railway account.");
  const refreshed = await tokenRequest({ grant_type: "refresh_token", refresh_token: refresh });
  const next = {
    access_token: String(refreshed.access_token),
    refresh_token: String(refreshed.refresh_token || refresh),
    expires_at: Date.now() + Number(refreshed.expires_in || 3600) * 1000,
    scope: String(refreshed.scope || stored.data.scope || ""),
    token_type: String(refreshed.token_type || "Bearer"),
  };
  const ciphertext = await encryptJson(next);
  await db().unsafe(
    "update public.skysource_provider_credentials set ciphertext=$1,encryption_key_version='v1',updated_at=now() where id=$2 and owner_id=$3",
    [ciphertext, stored.id, ownerId],
  );
  stored.data = next;
  return next;
}

export async function getRailwayAccess(ownerId: string): Promise<{ accessToken: string; environmentId: string; projectId: string }> {
  const connectionRows = await db().unsafe(
    "select project_id,environment_id,status from public.skysource_railway_connections where owner_id=$1 limit 1",
    [ownerId],
  );
  if (!connectionRows.length || connectionRows[0].status !== "connected") throw new Error("Connect a Railway account and select a project and environment.");
  const connection = connectionRows[0];
  if (!connection.project_id || !connection.environment_id) throw new Error("Choose the Railway project and environment SkySource should use.");
  const stored = await storedCredential(ownerId);
  let tokens = stored.data;
  if (Number(tokens.expires_at || 0) < Date.now() + 120_000) tokens = await refreshCredential(ownerId, stored);
  return { accessToken: String(tokens.access_token), environmentId: String(connection.environment_id), projectId: String(connection.project_id) };
}

export async function railwayConnection(ownerId: string) {
  const rows = await db().unsafe(
    "select railway_email,project_id,project_name,environment_id,environment_name,status,connected_at from public.skysource_railway_connections where owner_id=$1 limit 1",
    [ownerId],
  );
  return rows[0] || null;
}

export async function listRailwayProjects(ownerId: string) {
  const stored = await storedCredential(ownerId);
  let tokens = stored.data;
  if (Number(tokens.expires_at || 0) < Date.now() + 120_000) tokens = await refreshCredential(ownerId, stored);
  const accessToken = String(tokens.access_token);
  const data = await railwayGraphQL(accessToken, "query { externalWorkspaces { id name projects { id name } } }");
  const projects: Array<Record<string, unknown>> = [];
  for (const workspace of (data.externalWorkspaces || [])) {
    for (const project of (workspace.projects || [])) {
      let environments: Array<Record<string, unknown>> = [];
      try {
        const query = "query { project(id: " + JSON.stringify(project.id) + ") { id name environments { edges { node { id name } } } } }";
        const details = await railwayGraphQL(accessToken, query);
        environments = (details.project?.environments?.edges || []).map((edge: any) => edge.node);
      } catch {
        environments = [];
      }
      projects.push({
        id: String(project.id),
        name: String(project.name),
        workspaceId: String(workspace.id),
        workspaceName: String(workspace.name),
        environments: environments.map((env) => ({ id: String(env.id), name: String(env.name) })),
      });
    }
  }
  return projects;
}

export async function selectRailwayEnvironment(ownerId: string, projectId: string, environmentId: string) {
  if (!projectId || !environmentId) throw new Error("Choose both a Railway project and environment.");
  const projects = await listRailwayProjects(ownerId);
  const project = projects.find((p) => p.id === projectId);
  if (!project) throw new Error("That Railway project was not shared with SkySource. Reconnect and grant project access.");
  const environment = (project.environments as Array<{ id: string; name: string }>).find((e) => e.id === environmentId);
  if (!environment) throw new Error("That environment does not belong to the selected Railway project.");
  await db().unsafe(
    "update public.skysource_railway_connections set project_id=$1,project_name=$2,environment_id=$3,environment_name=$4,updated_at=now() where owner_id=$5",
    [projectId, String(project.name), environmentId, environment.name, ownerId],
  );
  return { projectId, projectName: String(project.name), environmentId, environmentName: environment.name };
}

export async function createOrGetRuntime(ownerId: string, workspaceId: string, agentId: string): Promise<any> {
  const access = await getRailwayAccess(ownerId);
  const existing = await db().unsafe(
    "select * from public.skysource_agent_runtimes where owner_id=$1 and agent_id=$2 limit 1",
    [ownerId, agentId],
  );
  if (existing.length) {
    const row = existing[0];
    if (String(row.project_id) === access.projectId && String(row.environment_id) === access.environmentId && row.sandbox_id) {
      try {
        const sandbox = await Sandbox.connect(String(row.sandbox_id), { token: access.accessToken, environmentId: access.environmentId });
        await sandbox.refresh();
        if (sandbox.status === "RUNNING" || sandbox.status === "CREATING") {
          if (sandbox.status === "RUNNING") { await sandbox.exec("pwd"); await sandbox.heartbeat(); }
          await db().unsafe(
            "update public.skysource_agent_runtimes set status=$1,region=$2,last_heartbeat_at=now(),updated_at=now() where id=$3 and owner_id=$4",
            [(sandbox.status === "CREATING" ? "provisioning" : String(sandbox.status).toLowerCase()), sandbox.region || null, row.id, ownerId],
          );
          return { ...row, status: sandbox.status === "CREATING" ? "provisioning" : String(sandbox.status).toLowerCase() };
        }
      } catch {
        // Missing or expired sandboxes are recreated from the durable files in Supabase.
      }
    }
  }
  if (existing.length && (String(existing[0].project_id) !== access.projectId || String(existing[0].environment_id) !== access.environmentId)) {
    const previous = existing[0];
    try {
      if (previous.sandbox_id) {
        const oldSandbox = await Sandbox.connect(String(previous.sandbox_id), { token: access.accessToken, environmentId: String(previous.environment_id) });
        await oldSandbox.destroy();
      }
      if (previous.checkpoint_name) {
        const oldCheckpoints = await Sandbox.checkpoints({ token: access.accessToken, environmentId: String(previous.environment_id) });
        const oldCheckpoint = oldCheckpoints.find((item) => item.key === previous.checkpoint_name);
        if (oldCheckpoint) await Sandbox.deleteCheckpoint(oldCheckpoint.id, { token: access.accessToken, environmentId: String(previous.environment_id) });
      }
    } catch {
      // Old project access may have been revoked; its sandbox expires on its own idle timeout.
    }
  }
  const reservation = await db().begin(async (tx) => {
    await tx.unsafe("select pg_advisory_xact_lock(hashtext($1))", ["skysource-env:" + access.projectId + ":" + access.environmentId]);
    await tx.unsafe("select pg_advisory_xact_lock(hashtext($1))", [ownerId + ":" + agentId]);
    const current = await tx.unsafe(
      "select * from public.skysource_agent_runtimes where owner_id=$1 and agent_id=$2 for update",
      [ownerId, agentId],
    );
    if (current.length && current[0].status === "provisioning" && Date.now() - new Date(current[0].updated_at).getTime() < 240000) {
      return { row: current[0], create: false, capacity: false };
    }
    const active = await tx.unsafe(
      "select count(*)::int as count from public.skysource_agent_runtimes where project_id=$1 and environment_id=$2 and ((status='provisioning' and updated_at>now()-interval '4 minutes') or (status in ('running','sleeping','failed','destroying') and sandbox_id is not null and last_heartbeat_at>now()-interval '6 minutes'))",
      [access.projectId, access.environmentId],
    );
    if (Number(active[0]?.count || 0) >= 8) {
      return { row: null, create: false, capacity: true };
    }
    const rows = await tx.unsafe(
      "insert into public.skysource_agent_runtimes(owner_id,workspace_id,agent_id,project_id,environment_id,status,updated_at) values($1,$2,$3,$4,$5,'provisioning',now()) on conflict(agent_id,owner_id) do update set workspace_id=excluded.workspace_id,project_id=excluded.project_id,environment_id=excluded.environment_id,sandbox_id=null,region=null,checkpoint_name=case when public.skysource_agent_runtimes.project_id is distinct from excluded.project_id or public.skysource_agent_runtimes.environment_id is distinct from excluded.environment_id then null else public.skysource_agent_runtimes.checkpoint_name end,checkpointed_at=case when public.skysource_agent_runtimes.project_id is distinct from excluded.project_id or public.skysource_agent_runtimes.environment_id is distinct from excluded.environment_id then null else public.skysource_agent_runtimes.checkpointed_at end,status='provisioning',updated_at=now() returning *",
      [ownerId, workspaceId, agentId, access.projectId, access.environmentId],
    );
    return { row: rows[0], create: true, capacity: false };
  });
  if (reservation.capacity) {
    return { status: "capacity", sandbox_id: null, message: "This Railway environment has reached SkySource's eight-computer fair-use limit. The task will wait until a computer is free." };
  }
  if (!reservation.row) throw new Error("Could not reserve a cloud computer.");
  if (!reservation.create) return { ...reservation.row, status: "provisioning" };
  try {
    let template: { name: string } | undefined;
    const checkpointName = String(reservation.row.checkpoint_name || "");
    if (checkpointName) {
      try {
        const checkpoints = await Sandbox.checkpoints({ token: access.accessToken, environmentId: access.environmentId });
        if (checkpoints.some((item) => item.key === checkpointName)) template = { name: checkpointName };
        else await db().unsafe("update public.skysource_agent_runtimes set checkpoint_name=null,checkpointed_at=null where id=$1 and owner_id=$2", [reservation.row.id, ownerId]);
      } catch {
        await db().unsafe("update public.skysource_agent_runtimes set checkpoint_name=null,checkpointed_at=null where id=$1 and owner_id=$2", [reservation.row.id, ownerId]);
      }
    }
    const input: Record<string, any> = {
      environmentId: access.environmentId,
      idleTimeoutMinutes: 5,
      resources: { cpu: 2, memoryGB: 2 },
      networkIsolation: "ISOLATED",
    };
    if (checkpointName && template) input.checkpointName = checkpointName;
    const result = await railwayGraphQL(access.accessToken,
      "mutation CreateSandbox($input: SandboxCreateInput!) { sandboxCreate(input: $input) { id status region image } }",
      { input });
    const sandbox = result.sandboxCreate;
    if (!sandbox?.id) throw new Error("Railway did not return a sandbox ID.");
    const rows = await db().unsafe(
      "update public.skysource_agent_runtimes set sandbox_id=$1,region=$2,status=$3,last_heartbeat_at=now(),updated_at=now() where id=$4 and owner_id=$5 returning *",
      [String(sandbox.id), sandbox.region || null, (sandbox.status === "CREATING" || !sandbox.status ? "provisioning" : String(sandbox.status).toLowerCase()), reservation.row.id, ownerId],
    );
    return rows[0];
  } catch (error) {
    await db().unsafe(
      "update public.skysource_agent_runtimes set status='failed',updated_at=now() where id=$1 and owner_id=$2",
      [reservation.row.id, ownerId],
    );
    const message = error instanceof Error ? error.message : String(error);
    if (/PROJECT_SANDBOXES|sandbox.{0,40}(not enabled|unavailable)|feature.{0,40}(not enabled|unavailable)|priority boarding/i.test(message)) {
      throw new Error("Railway Sandboxes are not enabled for this account. Enable Sandboxes through Priority Boarding in Railway, then reconnect.");
    }
    if (/\b(limit|quota|concurrent|concurrency|maximum)\b/i.test(message)) {
      return { status: "capacity", sandbox_id: null, message: "Railway has reached the selected plan's sandbox or usage limit. The agent will wait and retry without consuming a task retry." };
    }
    throw error;
  }
}

export async function runtimeSandbox(ownerId: string, runtimeId: string) {
  const rows = await db().unsafe(
    "select * from public.skysource_agent_runtimes where id=$1 and owner_id=$2 limit 1",
    [runtimeId, ownerId],
  );
  if (!rows.length || !rows[0].sandbox_id) throw new Error("The cloud computer is not ready yet.");
  const access = await getRailwayAccess(ownerId);
  const sandbox = await Sandbox.connect(String(rows[0].sandbox_id), { token: access.accessToken, environmentId: String(rows[0].environment_id) });
  await sandbox.refresh();
  return { row: rows[0], sandbox, accessToken: access.accessToken };
}

export async function heartbeatRuntime(ownerId: string, runtimeId: string) {
  const result = await runtimeSandbox(ownerId, runtimeId);
  if (result.sandbox.status === "RUNNING") await result.sandbox.heartbeat();
  await db().unsafe(
    "update public.skysource_agent_runtimes set status=$1,last_heartbeat_at=now(),updated_at=now() where id=$2 and owner_id=$3",
    [String(result.sandbox.status).toLowerCase(), result.row.id, ownerId],
  );
  return { status: String(result.sandbox.status).toLowerCase(), sandboxId: String(result.row.sandbox_id) };
}

export async function destroyRuntime(ownerId: string, runtimeId: string) {
  const result = await runtimeSandbox(ownerId, runtimeId);
  await result.sandbox.destroy();
  await db().unsafe(
    "update public.skysource_agent_runtimes set status='destroyed',updated_at=now() where id=$1 and owner_id=$2",
    [result.row.id, ownerId],
  );
  return { status: "destroyed" };
}

async function shellSession(ownerId: string, runtimeId: string) {
  const result = await runtimeSandbox(ownerId, runtimeId);
  const response = await fetch("https://backboard.railway.com/api/v1/shell-sessions", {
    method: "POST",
    headers: { authorization: "Bearer " + result.accessToken, "content-type": "application/json" },
    body: JSON.stringify({ environmentId: result.row.environment_id, instanceId: result.row.sandbox_id, kind: "sandbox", scope: "shell" }),
    redirect: "error",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.token || !data.baseUrl) throw new Error(String(data.error || data.message || "Could not connect to the cloud computer (" + response.status + ")."));
  return { row: result.row, token: String(data.token), baseUrl: String(data.baseUrl) };
}

export async function shellStart(ownerId: string, runtimeId: string, command: string, cwd = "/workspace", stdin = false) {
  if (!command || command.length > 16000) throw new Error("Terminal command must be between 1 and 16,000 characters.");
  const session = await shellSession(ownerId, runtimeId);
  const sessionName = "ss-" + crypto.randomUUID().replaceAll("-", "").slice(0, 20);
  const response = await fetch(session.baseUrl + "/http/exec", {
    method: "POST",
    headers: { authorization: "Bearer " + session.token, "content-type": "application/json" },
    body: JSON.stringify({ command, cwd, wait: false, stdin, sessionName, maxOutputBytes: 65536 }),
    redirect: "error",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok && response.status !== 202) throw new Error(String(data.message || data.error || "Command could not start (" + response.status + ")."));
  return { sessionName, running: true, ...data };
}

export async function shellPoll(ownerId: string, runtimeId: string, sessionName: string, fromSeq = 0) {
  const session = await shellSession(ownerId, runtimeId);
  const target = session.baseUrl + "/http/exec/" + encodeURIComponent(sessionName) + "/logs?fromSeq=" + Math.max(0, fromSeq);
  const response = await fetch(target, { headers: { authorization: "Bearer " + session.token }, redirect: "error" });
  const text = await response.text();
  if (!response.ok) throw new Error(text.slice(0, 240) || "Could not read terminal output (" + response.status + ").");
  const records = text.split("\n").filter(Boolean).flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
  return { records, nextSeq: records.reduce((n, r) => Math.max(n, Number(r.seq || n)), fromSeq) };
}

export async function shellInput(ownerId: string, runtimeId: string, sessionName: string, input: string, close = false) {
  if (input.length > 16000) throw new Error("Terminal input is too long.");
  const session = await shellSession(ownerId, runtimeId);
  const suffix = close ? "?close=true" : "";
  const response = await fetch(session.baseUrl + "/http/exec/" + encodeURIComponent(sessionName) + "/stdin" + suffix, {
    method: "POST",
    headers: { authorization: "Bearer " + session.token, "content-type": "application/octet-stream" },
    body: input,
    redirect: "error",
  });
  if (!response.ok) throw new Error((await response.text()).slice(0, 240) || "Could not send terminal input.");
  return { sent: true };
}

export async function shellKill(ownerId: string, runtimeId: string, sessionName: string, signal = "TERM") {
  const session = await shellSession(ownerId, runtimeId);
  const response = await fetch(session.baseUrl + "/http/exec/" + encodeURIComponent(sessionName) + "/kill", {
    method: "POST",
    headers: { authorization: "Bearer " + session.token, "content-type": "application/json" },
    body: JSON.stringify({ signal }),
    redirect: "error",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(data.message || data.error || "Could not stop terminal command."));
  return data;
}

export async function shellExec(ownerId: string, runtimeId: string, command: string, cwd = "/workspace", timeoutSec = 50) {
  if (!command || command.length > 16000) throw new Error("Command must be between 1 and 16,000 characters.");
  const session = await shellSession(ownerId, runtimeId);
  const response = await fetch(session.baseUrl + "/http/exec", {
    method: "POST",
    headers: { authorization: "Bearer " + session.token, "content-type": "application/json" },
    body: JSON.stringify({ command, cwd, wait: true, timeoutSec: Math.min(60, Math.max(1, timeoutSec)), maxOutputBytes: 262144 }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok && response.status !== 202) throw new Error(String(data.message || data.error || "Command failed to start (" + response.status + ")."));
  return data;
}

export async function disconnectRailway(ownerId: string) {
  let access: any = null;
  try { access = await getRailwayAccess(ownerId); } catch {}
  if (access) {
    const rows = await db().unsafe(
      "select id,agent_id,sandbox_id,environment_id,checkpoint_name from public.skysource_agent_runtimes where owner_id=$1",
      [ownerId],
    );
    for (const row of rows) {
      try {
        if (row.sandbox_id) {
          const sandbox = await Sandbox.connect(String(row.sandbox_id), { token: access.accessToken, environmentId: String(row.environment_id) });
          await sandbox.destroy();
        }
      } catch {
        // The sandbox may already have expired or been removed by Railway.
      }
    }
    const checkpointsByEnvironment = new Map<string, Set<string>>();
    for (const row of rows) {
      if (!row.checkpoint_name) continue;
      const environmentId = String(row.environment_id);
      if (!checkpointsByEnvironment.has(environmentId)) checkpointsByEnvironment.set(environmentId, new Set());
      checkpointsByEnvironment.get(environmentId)!.add(String(row.checkpoint_name));
    }
    for (const [environmentId, ownedNames] of checkpointsByEnvironment) {
      try {
        const checkpoints = await Sandbox.checkpoints({ token: access.accessToken, environmentId });
        for (const checkpoint of checkpoints.filter((item) => ownedNames.has(item.key))) {
          await Sandbox.deleteCheckpoint(checkpoint.id, { token: access.accessToken, environmentId }).catch(() => {});
        }
      } catch {
        // A previously selected project may no longer be shared with this app.
      }
    }
  }
  await db().unsafe("update public.skysource_tasks set status='failed',error='Railway connection removed',lease_until=null,updated_at=now() where owner_id=$1 and status in ('queued','running')", [ownerId]);
  await db().unsafe("delete from public.skysource_agent_runtimes where owner_id=$1", [ownerId]);
  await db().unsafe("delete from public.skysource_railway_connections where owner_id=$1", [ownerId]);
  await db().unsafe("delete from public.skysource_provider_credentials where owner_id=$1 and provider='railway' and label='oauth'", [ownerId]);
  return { disconnected: true };
}


export async function checkpointRuntime(ownerId: string, runtimeId: string, sandboxOverride?: any) {
  const rows = await db().unsafe(
    "select * from public.skysource_agent_runtimes where id=$1 and owner_id=$2 limit 1",
    [runtimeId, ownerId],
  );
  if (!rows.length || !rows[0].sandbox_id) return { saved: false, reason: "runtime_missing" };
  const row = rows[0];
  if (row.checkpointed_at && Date.now() - new Date(row.checkpointed_at).getTime() < 60000) {
    return { saved: false, skipped: true, reason: "recent_checkpoint", checkpointName: row.checkpoint_name };
  }
  const access = await getRailwayAccess(ownerId);
  const name = "skysource-agent-" + String(row.agent_id).replaceAll("-", "").slice(0, 12);
  const checkpoints = await Sandbox.checkpoints({ token: access.accessToken, environmentId: String(row.environment_id) });
  const alreadyExists = checkpoints.some((item) => item.key === name);
  const ownerRows = await db().unsafe(
    "select checkpoint_name from public.skysource_agent_runtimes where owner_id=$1 and project_id=$2 and environment_id=$3 and checkpoint_name is not null",
    [ownerId, row.project_id, row.environment_id],
  );
  const ownerNames = new Set(ownerRows.map((item: any) => String(item.checkpoint_name)));
  const owned = checkpoints.filter((item) => ownerNames.has(item.key) || item.key === name);
  if (!alreadyExists && owned.length >= 8) {
    const candidates = await db().unsafe(
      "select r.id,r.owner_id,r.agent_id,r.checkpoint_name from public.skysource_agent_runtimes r where r.owner_id=$1 and r.project_id=$2 and r.environment_id=$3 and r.checkpoint_name is not null and r.checkpoint_name<>$4 and not exists (select 1 from public.skysource_tasks t where t.owner_id=r.owner_id and t.agent_id=r.agent_id and t.status in ('queued','running')) and (r.last_heartbeat_at is null or r.last_heartbeat_at<now()-interval '45 seconds') and not exists (select 1 from public.skysource_terminal_sessions s where s.owner_id=r.owner_id and s.agent_id=r.agent_id and s.status='running' and s.last_input_at>now()-interval '15 minutes') order by r.checkpointed_at asc nulls first limit 1",
      [ownerId, row.project_id, row.environment_id, name],
    );
    const victim = candidates.find((candidate: any) => owned.some((item) => item.key === candidate.checkpoint_name));
    if (!victim) return { saved: false, reason: "checkpoint_limit" };
    const checkpoint = owned.find((item) => item.key === victim.checkpoint_name);
    if (checkpoint) await Sandbox.deleteCheckpoint(checkpoint.id, { token: access.accessToken, environmentId: String(row.environment_id) });
    await db().unsafe("update public.skysource_agent_runtimes set checkpoint_name=null,checkpointed_at=null where id=$1 and owner_id=$2", [victim.id, ownerId]);
  }
  const sandbox = sandboxOverride || (await runtimeSandbox(ownerId, runtimeId)).sandbox;
  if (sandbox.status === "SLEEPING") {
    await sandbox.heartbeat();
    await sandbox.refresh();
  }
  if (sandbox.status === "RUNNING") {
    await sandbox.exec("pwd");
    await sandbox.checkpoint(name);
    await db().unsafe(
      "update public.skysource_agent_runtimes set checkpoint_name=$1,checkpointed_at=now(),checkpoint_pending=false,last_heartbeat_at=now(),updated_at=now() where id=$2 and owner_id=$3",
      [name, runtimeId, ownerId],
    );
    return { saved: true, checkpointName: name };
  }
  return { saved: false, reason: "sandbox_not_running" };
}
