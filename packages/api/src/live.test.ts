import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app.js";
import { openStore } from "./store.js";

const start = { type: "session.start" as const, session_id: "live-test", agent_id: "tianyan", harness: "test", model: "fixture", cwd: "~/fixture", task: "fixture", host: "local" };
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "vivarium-live-"));
  const store = openStore(join(dir, "test.db"));
  return { store, app: createApp(store), close: () => { store.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test("live stream authenticates before subscribing, sends ready and committed changes, releases on cancel", async () => {
  const f = fixture();
  const previous = process.env.VIVARIUM_TOKEN;
  process.env.VIVARIUM_TOKEN = "live-test-token";
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    assert.equal((await f.app.request("/v1/live")).status, 401);
    assert.equal((await f.app.request("/v1/live?token=live-test-token")).status, 401);
    let listeners = 0;
    const subscribe = f.store.subscribeChanges.bind(f.store);
    f.store.subscribeChanges = listener => { listeners++; const off = subscribe(listener); return () => { listeners--; off(); }; };
    const response = await f.app.request("/v1/live", { headers: { Authorization: "Bearer live-test-token" } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type")!, /text\/event-stream/);
    assert.equal(response.headers.get("x-accel-buffering"), "no");
    reader = response.body!.getReader();
    const decoder = new TextDecoder();
    assert.match(decoder.decode((await reader.read()).value), /event: ready/);
    assert.equal(listeners, 1);
    const pending = reader.read();
    await f.store.insertEvents([start]);
    const changed = await pending;
    assert.match(decoder.decode(changed.value), /event: change/);
    assert.ok(f.store.getSession(start.session_id));
    assert.doesNotMatch(decoder.decode(changed.value), /live-test-token|fixture|tianyan/);
    await reader.cancel(); reader = undefined;
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(listeners, 0);
  } finally {
    await reader?.cancel();
    if (previous === undefined) delete process.env.VIVARIUM_TOKEN; else process.env.VIVARIUM_TOKEN = previous;
    f.close();
  }
});

test("store signals mutations after commit, never rejected writes or plain reads", async () => {
  const f = fixture();
  try {
    let updates = 0;
    const off = f.store.subscribeChanges(() => { updates++; assert.ok(f.store.listAgents().length); });
    await f.store.insertEvents([start]);
    assert.equal(updates, 1);
    f.store.createAgent({ agent_id: "new-line", display_name: "New" });
    f.store.updateAgent("new-line", { display_name: "Renamed" });
    f.store.reassignSession(start.session_id, "new-line");
    f.store.archiveSession(start.session_id, true);
    f.store.archiveSession(start.session_id, false);
    assert.equal(updates, 6);
    assert.throws(() => f.store.updateAgent("inbox", { archived: true }));
    await assert.rejects(f.store.insertEvents([{ ...start, type: "invalid" } as never]));
    f.store.getSession(start.session_id); f.store.listAgents();
    assert.equal(updates, 6);
    off();
    f.store.archiveSession(start.session_id, true);
    assert.equal(updates, 6);
  } finally { f.close(); }
});

test("unchanged Paseo snapshots and repeated errors do not cause refresh feedback loops", async () => {
  const f = fixture();
  try {
    await f.store.insertEvents([start]);
    f.store.bindSession(start.session_id, "remote-test");
    let updates = 0;
    f.store.subscribeChanges(() => { updates++; });
    const snapshot = { agent: { id: "remote-test" }, items: [] };
    f.store.saveConnection(start.session_id, snapshot, "paused", null);
    assert.equal(updates, 1);
    f.store.saveConnection(start.session_id, snapshot, "paused", null);
    assert.equal(updates, 1);
    f.store.connectionError(start.session_id, "offline");
    f.store.connectionError(start.session_id, "offline");
    assert.equal(updates, 2);
    f.store.saveConnection(start.session_id, snapshot, "paused", null);
    assert.equal(updates, 3, "recovery is observable even when dialogue is unchanged");
    f.store.saveConnection(start.session_id, { ...snapshot, items: [{ text: "new" }] }, "running", null);
    assert.equal(updates, 4);
  } finally { f.close(); }
});

test("terminal sessions do not repeatedly broadcast an unchanged upstream snapshot", async () => {
  const f = fixture();
  try {
    await f.store.insertEvents([start]);
    f.store.bindSession(start.session_id, "remote-test");
    const snapshot = { agent: { id: "remote-test" }, items: [] };
    f.store.saveConnection(start.session_id, snapshot, "paused", null);
    await f.store.insertEvents([{ type: "session.end", session_id: start.session_id, outcome: "success" }]);
    let updates = 0;
    f.store.subscribeChanges(() => { updates++; });
    f.store.saveConnection(start.session_id, snapshot, "paused", null);
    assert.equal(updates, 0);
    assert.equal(f.store.getSession(start.session_id)!.session.runtime_state, null);
  } finally { f.close(); }
});
