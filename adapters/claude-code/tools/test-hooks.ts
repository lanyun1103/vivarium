import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { parseEventsBatch } from "@vivarium/schema";
import {
  buildNotificationEvents, buildSessionEndEvents, buildStopEvents,
  buildToolResultEvents, buildUserPromptEvents,
} from "./hook-lib.js";
import { postEvents } from "./post-events.js";

const opts = { maxTurnChars: 80 };
const session_id = "claude-hook-fixture";
const FixedDate = class extends Date {
  constructor() { super("2026-11-01T00:00:00.000Z"); }
};
const OriginalDate = globalThis.Date;
globalThis.Date = FixedDate as DateConstructor;
try {
  const running = buildUserPromptEvents({ session_id, prompt: "work" }, opts);
  assert.deepEqual(running.map((e) => e.type), ["session.state", "session.turn"]);
  assert.deepEqual(running[0], {
    type: "session.state", session_id, at: "2026-11-01T00:00:00.000Z",
    state: "running", reason: "user_prompt_submitted",
  });
  // Lifecycle does not depend on turn-text availability in older hook inputs.
  assert.equal(buildUserPromptEvents({ session_id }, opts).length, 1);
  assert.deepEqual(buildUserPromptEvents({}, opts), []);
  const paused = buildStopEvents({ session_id, last_assistant_message: "done" }, opts);
  assert.deepEqual(paused.map((e) => e.type), ["session.turn", "session.state"]);
  const pauseState = paused.at(-1);
  assert.equal(pauseState?.type === "session.state" && pauseState.state, "paused");
  assert.equal(buildStopEvents({ session_id }, opts).length, 1);
  assert.deepEqual(buildStopEvents({ session_id, stop_hook_active: true }, opts), []);
  assert.deepEqual(buildStopEvents({}, opts), []);
  const waiting = buildNotificationEvents({ session_id, notification_type: "permission_prompt" });
  assert.equal(waiting[0]?.type === "session.state" && waiting[0].state, "waiting_input");
  for (const notification_type of ["idle_prompt", "auth_success", "", undefined]) {
    assert.deepEqual(buildNotificationEvents({ session_id, notification_type }), []);
  }
  assert.deepEqual(buildNotificationEvents({ notification_type: "permission_prompt" }), []);
  const resumed = ["PostToolUse", "PostToolUseFailure"].flatMap((hook_event_name) =>
    buildToolResultEvents({ session_id, tool_name: "Bash", hook_event_name }));
  assert.equal(resumed.length, 2);
  assert(resumed.every((e) => e.type === "session.state" && e.state === "running"));
  assert.deepEqual(buildToolResultEvents({ session_id, hook_event_name: "PreToolUse", tool_name: "Bash" }), []);
  const terminal = buildSessionEndEvents({ session_id, reason: "logout" });
  assert.equal(terminal[0]?.type, "session.end");
  parseEventsBatch({ events: [...running, ...paused, ...waiting, ...resumed, ...terminal] });
} finally {
  globalThis.Date = OriginalDate;
}

const fragment = JSON.parse(readFileSync(new URL("../templates/settings.permissions.fragment.json", import.meta.url), "utf8"));
assert.equal(fragment.hooks.Notification[0].matcher, "^permission_prompt$");
assert(fragment.hooks.PostToolUse && fragment.hooks.PostToolUseFailure);
const baseFragment = JSON.parse(readFileSync(new URL("../templates/settings.local.fragment.json", import.meta.url), "utf8"));
type HookGroup = { hooks: Array<{ async?: boolean; timeout: number }> };
for (const template of [baseFragment, fragment]) {
  for (const [event, groups] of Object.entries(template.hooks) as Array<[string, HookGroup[]]>) {
    for (const group of groups) for (const hook of group.hooks) {
      assert.notEqual(hook.async, true, `${event} must preserve lifecycle ordering`);
      assert(hook.timeout <= (event === "SessionEnd" ? 5 : 3), `${event} must be bounded`);
    }
  }
}

// Real subprocess: malformed stdin and unreachable API remain silent and exit 0.
const tsx = fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url));
const hookRun = fileURLToPath(new URL("./hook-run.ts", import.meta.url));
for (const [hook, input] of [
  ["UserPromptSubmit", "{malformed"],
  ["Notification", "null"],
  ["Stop", JSON.stringify({ session_id, last_assistant_message: "done" })],
]) {
  const result = spawnSync(process.execPath, [tsx, hookRun, hook], {
    input, encoding: "utf8", timeout: 10000,
    env: { ...process.env, VIVARIUM_URL: "http://127.0.0.1:1" },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "");
}

// Verify the actual CLI sends canonical state events to ingest, without a real API.
const received: unknown[] = [];
let stallResponses = false;
const server = createServer(async (request, response) => {
  assert.equal(request.url, "/v1/events");
  let body = "";
  for await (const chunk of request) body += String(chunk);
  const parsed = parseEventsBatch(JSON.parse(body));
  received.push(...parsed.events);
  if (stallResponses) return;
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(JSON.stringify({ accepted: parsed.events.length }));
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
try {
  const address = server.address();
  assert(address && typeof address === "object");
  for (const [hook, input] of [
    ["UserPromptSubmit", { session_id, prompt: "fixture" }],
    ["Notification", { session_id, notification_type: "permission_prompt" }],
    ["ToolResult", { session_id, hook_event_name: "PostToolUse", tool_name: "Bash" }],
    ["Stop", { session_id, last_assistant_message: "done" }],
  ] as const) {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, [tsx, hookRun, hook], {
        env: { ...process.env, VIVARIUM_URL: `http://127.0.0.1:${address.port}` },
        timeout: 10000,
      });
      child.on("error", reject);
      child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`hook exit ${code}`)));
      child.stdin.end(JSON.stringify(input));
    });
  }
  const events = parseEventsBatch({ events: received }).events;
  assert.deepEqual(events.filter((e) => e.type === "session.state").map((e) => e.state),
    ["running", "waiting_input", "running", "paused"]);
  // An API that accepts a connection but never replies must not block Claude.
  stallResponses = true;
  const began = Date.now();
  assert.equal(await postEvents(buildUserPromptEvents({ session_id }, opts), {
    baseUrl: `http://127.0.0.1:${address.port}`, softFail: true, timeoutMs: 100,
  }), false);
  assert(Date.now() - began < 2000, "stalled ingest exceeded the deadline");
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
console.log("test-hooks: lifecycle, permission filtering, ingest, validation, fail-soft subprocesses OK");
