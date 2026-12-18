import { assertEquals, assertThrows } from "jsr:@std/assert@1.0.14";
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
