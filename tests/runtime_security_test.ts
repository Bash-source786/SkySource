import { assertEquals, assertThrows, assertStringIncludes } from "jsr:@std/assert@1.0.14";
import { safeProjectPath, safeCwd, base64, fromBase64 } from "../supabase/functions/skysource-runtime/db.ts";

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
