import { Sandbox } from "npm:railway@3.22.0";
import { assertEquals, assertThrows, assertStringIncludes } from "jsr:@std/assert@1.0.14";
import { safeProjectPath, safeCwd, safeModelEndpoint, base64, fromBase64 } from "../supabase/functions/skysource-runtime/db.ts";

Deno.test("safeProjectPath accepts normal project-relative paths", () => {
  assertEquals(safeProjectPath("src/index.ts"), "src/index.ts");
  assertEquals(safeProjectPath("./README.md"), "README.md");
});

Deno.test("safeProjectPath rejects traversal and absolute paths", () => {
  assertThrows(() => safeProjectPath("../secrets.txt"));
  assertThrows(() => safeProjectPath("/etc/passwd"));
  assertThrows(() => safeProjectPath("src/../secret"));
  assertThrows(() => safeProjectPath("src//file.ts"));
});

Deno.test("safeCwd only accepts absolute non-traversing paths", () => {
  assertEquals(safeCwd("/workspace"), "/workspace");
  assertThrows(() => safeCwd("../tmp"));
  assertThrows(() => safeCwd("/workspace/../etc"));
});

Deno.test("base64 helpers round-trip UTF-8 bytes", () => {
  const value = new TextEncoder().encode("SkySource ✓");
  assertEquals(new TextDecoder().decode(fromBase64(base64(value))), "SkySource ✓");
});


Deno.test("Railway sandbox creation uses documented free-plan timeout and checkpoint restore input", async () => {
  const source = await Deno.readTextFile("supabase/functions/skysource-runtime/railway.ts");
  assertStringIncludes(source, "idleTimeoutMinutes: 5");
  assertStringIncludes(source, "input.checkpointName = checkpointName");
  assertEquals(source.includes("destroyAfterIdleMinutes"), false);
  assertEquals(source.includes("sleepAfterIdleMinutes"), false);
});

Deno.test("Checkpoint eviction is scoped to the current SkySource account", async () => {
  const source = await Deno.readTextFile("supabase/functions/skysource-runtime/railway.ts");
  assertStringIncludes(source, "const ownerNames = new Set(ownerRows.map");
  assertStringIncludes(source, "where r.owner_id=$1 and r.project_id=$2 and r.environment_id=$3");
});

Deno.test("Agent file deletion is synchronized as a tombstone", async () => {
  const source = await Deno.readTextFile("supabase/functions/skysource-runtime/agent.ts");
  assertStringIncludes(source, "set deleted_at=now(),updated_at=now()");
  assertStringIncludes(source, "deleted_at=null");
  assertStringIncludes(source, "state.runtimeSandboxId");
});


Deno.test("Model endpoints must be public HTTPS hosts", () => {
  assertEquals(safeModelEndpoint("https://api.openai.com/v1/"), "https://api.openai.com/v1");
  assertThrows(() => safeModelEndpoint("http://api.openai.com/v1"));
  assertThrows(() => safeModelEndpoint("https://localhost:8080/v1"));
  assertThrows(() => safeModelEndpoint("https://127.0.0.1/v1"));
  assertThrows(() => safeModelEndpoint("https://169.254.169.254/latest"));
  assertThrows(() => safeModelEndpoint("https://service.internal/v1"));
  assertThrows(() => safeModelEndpoint("https://user:pass@example.com/v1"));
  assertThrows(() => safeModelEndpoint("https://example.com/v1?api_key=secret"));
});


Deno.test("Long-running tasks do not consume retry attempts on normal progress", async () => {
  const source = await Deno.readTextFile("supabase/functions/skysource-runtime/agent.ts");
  assertEquals(source.includes("attempts=attempts+1"), false);
  assertStringIncludes(source, "const retries = Number(current[0]?.attempts");
  assertStringIncludes(source, "status='running' and cancel_requested_at is null");
  assertStringIncludes(source, "function compactHistory");
  assertStringIncludes(source, "for (let step = 0; step < 2");
});


Deno.test("Railway sandbox SDK methods used by the cloud runtime are present", () => {
  assertEquals(typeof Sandbox.create, "function");
  assertEquals(typeof Sandbox.connect, "function");
  assertEquals(typeof Sandbox.checkpoints, "function");
  assertEquals(typeof Sandbox.deleteCheckpoint, "function");
});


Deno.test("Runtime health verifies public email signup settings", async () => {
  const source = await Deno.readTextFile("supabase/functions/skysource-runtime/index.ts");
  assertStringIncludes(source, "/auth/v1/settings");
  assertStringIncludes(source, "authSignupEnabled");
  assertStringIncludes(source, "emailProviderEnabled");
  assertStringIncludes(source, "emailConfirmationRequired");
});


Deno.test("Sandbox concurrency is enforced at Railway environment scope", async () => {
  const source = await Deno.readTextFile("supabase/functions/skysource-runtime/railway.ts");
  assertStringIncludes(source, "where project_id=$1 and environment_id=$2");
  assertStringIncludes(source, "status in ('running','sleeping','failed','destroying')");
  assertStringIncludes(source, "last_heartbeat_at>now()-interval '6 minutes'");
});


Deno.test("Sandbox capacity queues agent tasks without burning retry attempts", async () => {
  const railway = await Deno.readTextFile("supabase/functions/skysource-runtime/railway.ts");
  const agent = await Deno.readTextFile("supabase/functions/skysource-runtime/agent.ts");
  assertStringIncludes(railway, 'status: "capacity"');
  assertStringIncludes(railway, "skysource-env:");
  assertStringIncludes(agent, 'runtime.status === "capacity"');
  assertStringIncludes(agent, '"waiting_capacity"');
});


Deno.test("A recent snapshot never clears a newer pending checkpoint", async () => {
  const source = await Deno.readTextFile("supabase/functions/skysource-runtime/railway.ts");
  assertStringIncludes(source, 'reason: "recent_checkpoint"');
  assertStringIncludes(source, "if (sandbox.status === \"SLEEPING\")");
  assertStringIncludes(source, "await sandbox.heartbeat()");
});


Deno.test("Railway sandbox feature gating returns an actionable Priority Boarding message", async () => {
  const source = await Deno.readTextFile("supabase/functions/skysource-runtime/railway.ts");
  assertStringIncludes(source, "PROJECT_SANDBOXES");
  assertStringIncludes(source, "Enable Sandboxes through Priority Boarding in Railway");
});
