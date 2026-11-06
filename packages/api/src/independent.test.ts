import assert from "node:assert/strict";
import { test } from "node:test";
import { openStore } from "./store.js";
import { createApp } from "./app.js";
import type { VivariumEvent } from "@vivarium/schema";

const start = (id: string, key = "installation:/a/app"): Extract<VivariumEvent, { type: "session.start" }> => ({
  type: "session.start", session_id: id, event_id: `start-${id}`, agent_id: "codex:native", harness: "codex",
  model: "unknown", cwd: "~/app", task: "Codex session", host: "installation", project: { key, name: "app" },
});
test("fresh install has no personal groups; exact project identity groups tools but not same-name directories", async () => {
  const store = openStore(":memory:");
  try {
    assert.deepEqual(store.listAgents().map(a => a.agent_id), ["inbox"]);
    await store.insertEvents([start("one"), { ...start("two"), harness: "claude-code" }, start("three", "installation:/b/app")]);
    assert.equal(store.getSession("one")!.session.agent_id, store.getSession("two")!.session.agent_id);
    assert.notEqual(store.getSession("one")!.session.agent_id, store.getSession("three")!.session.agent_id);
    store.reassignSession("one", "inbox");
    await store.insertEvents([{ ...start("one"), event_id: "metadata-retry" }]);
    assert.equal(store.getSession("one")!.session.agent_id, "inbox");
  } finally { store.close(); }
});
test("queue replay is idempotent and cannot undo state; telemetry does not grant control", async () => {
  const store = openStore(":memory:");
  try {
    const events: VivariumEvent[] = [start("native"), { type: "session.state", session_id: "native", event_id: "paused-1", state: "paused" }];
    assert.equal(await store.insertEvents(events), 2);
    assert.equal(await store.insertEvents(events), 0);
    assert.equal(store.getSession("native")!.session.runtime_state, "paused");
    const app = createApp(store);
    const control = await (await app.request("/v1/sessions/native/control")).json() as import("./connectors.js").ControlSnapshot;
    assert.equal(control.connected, false); assert.equal(control.capabilities?.reply, false);
    assert.equal((await app.request("/v1/sessions/native/control/actions", { method: "POST", headers: { "content-type": "application/json", "X-Vivarium-Control": "1" }, body: JSON.stringify({ command_id: "test-test-test-test", action: { kind: "message", text: "no" } }) })).status, 409);
    assert.equal((await app.request("/v1/connections/unknown")).status, 404);
    assert.equal(((await (await app.request("/v1/connectors")).json()) as { connectors: {id:string}[] }).connectors[0].id, "claude-code");
  } finally { store.close(); }
});
test("v4 migration preserves existing groups, verified bindings, snapshots and receipts", async () => {
  const store = openStore(":memory:");
  try {
    store.createAgent({ agent_id: "personal-kept", display_name: "Personal group" });
    await store.insertEvents([{ ...start("legacy-binding"), project: undefined, agent_id: "personal-kept" }]);
    store.bindSession("legacy-binding", "remote-id");
    store.saveConnection("legacy-binding", { fixture: true }, "paused", "fixture");
    store.beginCommand("old-command", "legacy-binding", "fingerprint"); store.finishCommand("old-command", "sent");
    // Reconstruct v4's exact connection shape to exercise the additive upgrade.
    store.db.exec(`ALTER TABLE session_connections RENAME TO newer;
      CREATE TABLE session_connections (session_id TEXT PRIMARY KEY REFERENCES sessions(session_id), remote_id TEXT NOT NULL UNIQUE, snapshot TEXT, synced_at TEXT, error TEXT);
      INSERT INTO session_connections SELECT session_id, remote_id, snapshot, synced_at, error FROM newer;
      DROP TABLE newer; DELETE FROM schema_migrations WHERE version = 5;`);
    const { migrate } = await import("./migrate.js"); migrate(store.db);
    assert.equal(store.connection("legacy-binding")?.connector_id, "paseo");
    assert.equal(store.getSession("legacy-binding")?.session.agent_id, "personal-kept");
    assert.equal(store.connection("legacy-binding")?.snapshot, JSON.stringify({ fixture: true }));
    assert.equal(store.command("old-command")?.status, "sent");
    await store.insertEvents([start("other")]);
    store.bindSession("other", "remote-id", "another-source");
    assert.equal(store.connection("other")?.connector_id, "another-source");
  } finally { store.close(); }
});
