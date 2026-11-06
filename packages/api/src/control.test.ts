import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "./store.js";
import { ConnectorRegistry } from "./connectors.js";
import { createApp } from "./app.js";
import { PaseoService, type Snapshot, type Bridge } from "./paseo.js";

const remoteId = "12345678-1234-1234-1234-123456789abc";
const sessionId = `paseo:${remoteId}`;
const headers = { "content-type": "application/json", "X-Vivarium-Control": "1", Origin: "http://localhost:5173" };
const snapshot = (): Snapshot => ({ agent: { id: remoteId, title: "test", provider: "codex", model: "test", cwd: "/test", status: "idle", pendingPermissions: [] }, items: [{ type: "assistant_message", text: "下一步做什么？" }] });
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "vivarium-control-"));
  const path = join(dir, "data.db");
  const store = openStore(path);
  store.createAgent({ agent_id: "tianyan", display_name: "Test project" });
  const calls: Record<string, unknown>[] = [];
  const state = { snapshot: snapshot(), offline: false, ambiguous: false };
  const bridge: Bridge = async request => {
    calls.push(request);
    if (state.offline) throw new Error("offline");
    if (request.op === "inspect") return structuredClone(state.snapshot);
    if (request.op === "list") return [state.snapshot.agent];
    if (state.ambiguous) throw new Error("lost ACK");
    return { accepted: true };
  };
  const service = new PaseoService(store, bridge);
  const app = createApp(store, new ConnectorRegistry(store, [service]));
  const post = (path: string, body: unknown, extra = {}) => app.request(path, { method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify(body) });
  return { store, service, app, state, calls, post, path, close: () => { store.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test("archive is persistent, hides sessions and counts, preserves data, and telemetry cannot unarchive", async () => {
  const f = fixture();
  try {
    await f.service.connect(remoteId, "tianyan");
    assert.equal((await f.post(`/v1/sessions/${sessionId}/archive`, { archived: true })).status, 200);
    assert.equal(f.store.listSessions().length, 0);
    assert.equal(f.store.getAgent("tianyan")!.session_count, 0);
    assert.equal(f.store.agentProgress("tianyan").total, 0);
    assert.equal(f.store.listSessions({ archived: true }).length, 1);
    await f.store.insertEvents([{ type: "session.heartbeat", session_id: sessionId, alive: true }]);
    await f.service.sync(sessionId);
    assert.ok(f.store.getSession(sessionId)!.session.archived_at);
    const reopened = openStore(f.path);
    assert.ok(reopened.getSession(sessionId)!.session.archived_at); reopened.close();
    assert.equal((await f.post(`/v1/sessions/${sessionId}/archive`, { archived: false })).status, 200);
    assert.equal(f.store.listSessions().length, 1);
    assert.equal(f.calls.filter(c => c.op !== "inspect").length, 0, "archive never sends an upstream operation");
  } finally { f.close(); }
});

test("actual bridge transports text and permission answers over stdin without shell interpretation", () => {
  const dir = mkdtempSync(join(tmpdir(), "vivarium-bridge-"));
  try {
    mkdirSync(join(dir, "utils"));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
    writeFileSync(join(dir, "utils", "daemon-target.js"), "export const selectDaemonTarget = () => ({});");
    writeFileSync(join(dir, "utils", "client.js"), `
      export async function connectToDaemon() { return {
        fetchAgent: async () => ({agent: {id: '${remoteId}', status: 'idle', pendingPermissions: process.env.BRIDGE_PERMISSION ? [{id:'q1'}] : []}}),
        sendAgentMessage: async (id, text) => { if (text !== process.env.EXPECT_TEXT) throw new Error('text changed'); },
        respondToPermission: async (id, requestId, response) => { if(requestId !== 'q1' || response.updatedInput.answers.Q !== process.env.EXPECT_TEXT) throw new Error('answer changed'); },
        close: async () => {},
      }; }
    `);
    const text = '回答\n`$(ignored) & "quoted" \\path';
    const script = fileURLToPath(new URL("../../../adapters/paseo/bridge.mjs", import.meta.url));
    for (const permission of [false, true]) {
      const request = permission
        ? { op: "permission", id: remoteId, requestId: "q1", response: { behavior: "allow", updatedInput: { answers: { Q: text } } } }
        : { op: "send", id: remoteId, text };
      const child = spawnSync(process.execPath, [script], {
        input: JSON.stringify(request), encoding: "utf8", timeout: 10000,
        env: { ...process.env, VIVARIUM_PASEO_CLIENT: dir, EXPECT_TEXT: text, BRIDGE_PERMISSION: permission ? "1" : "" },
      });
      assert.equal(child.status, 0, child.stderr);
      assert.deepEqual(JSON.parse(child.stdout), { ok: true, result: { accepted: true } });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("ingest identity does not grant control; exact verified connection enables reply and roundtrip text", async () => {
  const f = fixture();
  try {
    await f.store.insertEvents([{ type: "session.heartbeat", session_id: "fake", alive: true }]);
    assert.equal((await f.service.control("fake")).connected, false);
    await assert.rejects(f.service.act("fake", "command-000000001", { kind: "message", text: "hello" }));
    await f.service.connect(remoteId, "tianyan");
    assert.equal((await f.service.control(sessionId)).turns?.[0]?.content, "下一步做什么？");
    const action = { kind: "message", text: '回答中文\n`$() & "quoted"' };
    assert.equal((await f.service.act(sessionId, "command-000000001", action)).status, "sent");
    assert.equal((await f.service.act(sessionId, "command-000000001", action)).status, "sent");
    assert.equal(f.calls.filter(c => c.op === "send").length, 1);
    assert.equal(f.calls.find(c => c.op === "send")!.text, action.text);
    await assert.rejects(f.service.act(sessionId, "command-000000001", { ...action, text: "different" }));
    await f.service.sync(sessionId);
  } finally { f.close(); }
});

test("ambiguous delivery is persisted and never resent, including after restart", async () => {
  const f = fixture();
  try {
    await f.service.connect(remoteId, "tianyan"); f.state.ambiguous = true;
    const action = { kind: "message", text: "hello" };
    assert.equal((await f.service.act(sessionId, "command-000000002", action)).status, "unknown");
    const service = new PaseoService(f.store, async () => { throw new Error("must not resend"); });
    assert.equal((await service.act(sessionId, "command-000000002", action)).status, "unknown");
    assert.equal(f.calls.filter(c => c.op === "send").length, 1);
  } finally { f.close(); }
});

test("questions target exact pending request and require every answer; permissions preserve selected action", async () => {
  const f = fixture();
  try {
    await f.service.connect(remoteId, "tianyan");
    f.state.snapshot.agent.pendingPermissions = [{ id: "q1", name: "request_user_input_async", kind: "question", input: { questions: [{ header: "Question 1", question: "怎么继续？" }, { header: "Question 2", question: "用什么？" }] } }];
    assert.equal((await f.service.control(sessionId)).can_reply, false);
    assert.equal(f.store.getSession(sessionId)!.session.runtime_state, "waiting_input");
    await assert.rejects(f.service.act(sessionId, "command-000000003", { kind: "message", text: "yes" }));
    await assert.rejects(f.service.act(sessionId, "command-000000004", { kind: "permission", request_id: "old", behavior: "allow" }));
    await assert.rejects(f.service.act(sessionId, "command-000000005", { kind: "permission", request_id: "q1", behavior: "allow", answers: { "Question 1": "yes" } }));
    const answers = { "Question 1": "继续", "Question 2": "Codex" };
    assert.equal((await f.service.act(sessionId, "command-000000006", { kind: "permission", request_id: "q1", behavior: "allow", answers })).status, "sent");
    assert.deepEqual((f.calls.find(c => c.op === "permission")!.response as { updatedInput: { answers: unknown } }).updatedInput.answers, answers);
    await f.service.sync(sessionId);
    f.state.snapshot.agent.pendingPermissions = [{ id: "p1", name: "shell", kind: "tool", actions: [{ id: "once", label: "Allow once", behavior: "allow" }] }];
    await assert.rejects(f.service.act(sessionId, "command-000000007", { kind: "permission", request_id: "p1", behavior: "allow", action_id: "all" }));
    assert.equal((await f.service.act(sessionId, "command-000000008", { kind: "permission", request_id: "p1", behavior: "allow", action_id: "once" })).status, "sent");
    await f.service.sync(sessionId);
  } finally { f.close(); }
});

test("offline, closed, archived and cross-origin requests cannot send to AI", async () => {
  const f = fixture();
  try {
    await f.service.connect(remoteId, "tianyan");
    const path = `/v1/sessions/${sessionId}/control/actions`;
    const body = { command_id: "command-000000009", action: { kind: "message", text: "hello" } };
    assert.equal((await f.post(path, body, { Origin: "https://elsewhere.example" })).status, 403);
    assert.equal((await f.post(path, body, { "X-Vivarium-Control": "" })).status, 403);
    f.store.archiveSession(sessionId, true);
    assert.equal((await f.post(path, body)).status, 409);
    f.store.archiveSession(sessionId, false); f.state.snapshot.agent.status = "closed";
    assert.equal((await f.post(path, body)).status, 409);
    f.state.snapshot.agent.status = "idle"; f.state.offline = true;
    assert.equal((await f.service.control(sessionId)).can_reply, false);
    assert.equal((await f.post(path, body)).status, 502);
    assert.equal(f.calls.filter(c => c.op === "send").length, 0);
    assert.equal((await f.post('/v1/sessions/missing/archive', { archived: true })).status, 404);
  } finally { f.close(); }
});

test("active and archived pagination have stable separate pages", async () => {
  const f = fixture();
  try {
    for (let i = 0; i < 5; i++) await f.store.insertEvents([{ type: "session.heartbeat", session_id: `s${i}`, alive: true }]);
    f.store.archiveSession("s0", true);
    type Page = { has_more: boolean; sessions: Array<{ session_id: string }> };
    const first = await (await f.app.request('/v1/sessions?limit=2')).json() as Page;
    const second = await (await f.app.request('/v1/sessions?limit=2&offset=2')).json() as Page;
    assert.equal(first.has_more, true); assert.equal(second.has_more, false);
    assert.equal(new Set([...first.sessions, ...second.sessions].map(s => s.session_id)).size, 4);
    assert.equal(((await (await f.app.request('/v1/sessions?archived=1')).json()) as Page).sessions.length, 1);
  } finally { f.close(); }
});
