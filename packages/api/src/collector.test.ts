import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { openStore } from "./store.js";
import { createCollector } from "./collector.js";

test("native hooks spool offline, collector survives replay/restart and quarantines malformed records", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vivarium-collector-"));
  const script = fileURLToPath(new URL("../../../scripts/lib/native-hooks.mjs", import.meta.url));
  writeFileSync(join(dir, "installation.json"), JSON.stringify({ instanceId: "test-installation" }));
  let store = openStore(join(dir, "test.db"));
  try {
    for (const tool of ["claude-code", "codex"]) {
      for (const event of ["SessionStart", "UserPromptSubmit", "PermissionRequest", "PostToolUse", "Stop"]) {
        const result = spawnSync(process.execPath, [script, tool, dir], { input: JSON.stringify({ session_id: "same-native", hook_event_name: event, cwd: "/workspace/project", tool_name: "Bash" }), encoding: "utf8" });
        assert.equal(result.status, 0); assert.equal(result.stdout, "");
      }
    }
    const queue = join(dir, "queue");
    const first = readdirSync(queue).sort()[0];
    const replay = readFileSync(join(queue, first));
    writeFileSync(join(queue, "0000000000000000-000000000000000000000000-bad.json"), "broken");
    const collector = createCollector(store, dir);
    await Promise.all([collector.drain(), collector.drain()]);
    assert.equal(store.listSessions().length, 2);
    assert.equal(new Set(store.listSessions().map(s => s.agent_id)).size, 1);
    assert.ok(store.listSessions().every(s => s.runtime_state === "paused"));
    assert.equal(readdirSync(queue).length, 0);
    assert.equal(readdirSync(join(dir, "queue-rejected")).length, 1);
    const count = store.countEvents();
    store.close(); store = openStore(join(dir, "test.db"));
    writeFileSync(join(queue, first), replay);
    await createCollector(store, dir).drain();
    assert.equal(store.countEvents(), count);
    assert.ok(store.listSessions().every(s => s.runtime_state === "paused"));
    // Unrelated file names are not executed or interpreted.
    mkdirSync(join(queue, "not-an-event"));
    await createCollector(store, dir).drain();
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});
