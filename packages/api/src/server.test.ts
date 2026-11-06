import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { startServer } from "./server.js";

test("one loopback process serves UI/API, enforces auth and origins, and shuts down with an SSE reader", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vivarium-server-"));
  const web = join(dir, "web"); mkdirSync(web); writeFileSync(join(web, "index.html"), "<!doctype html><title>Vivarium fixture</title>");
  const previous = process.env.VIVARIUM_TOKEN; process.env.VIVARIUM_TOKEN = "fixture-token";
  const runtime = await startServer({ dataDir: dir, webRoot: web, port: 0 });
  const address = runtime.server.address() as AddressInfo;
  const base = `http://127.0.0.1:${address.port}`;
  const headers = { Authorization: "Bearer fixture-token" };
  try {
    assert.equal(address.address, "127.0.0.1");
    await assert.rejects(startServer({ dataDir: dir, port: 0 }), /already has a running/);
    assert.match(await (await fetch(base)).text(), /Vivarium fixture/);
    assert.equal((await fetch(`${base}/v1/sessions`)).status, 401);
    assert.equal((await fetch(`${base}/v1/missing`, { headers })).status, 404);
    assert.equal((await fetch(`${base}/v1/connectors`, { headers })).status, 200);
    const event = { events: [{ type: "session.heartbeat", session_id: "fixture", alive: true }] };
    assert.equal((await fetch(`${base}/v1/events`, { method: "POST", headers: { ...headers, Origin: "https://untrusted.invalid", "Content-Type": "application/json" }, body: JSON.stringify(event) })).status, 403);
    assert.equal((await fetch(`${base}/v1/events`, { method: "POST", headers: { ...headers, Origin: base, "Content-Type": "application/json" }, body: JSON.stringify(event) })).status, 200);
    assert.equal((await fetch(`${base}/v1/sessions/fixture/archive`, { method: "POST", headers: { ...headers, Origin: base, "X-Vivarium-Control": "1", "Content-Type": "application/json" }, body: JSON.stringify({ archived: true }) })).status, 200);
    const live = await fetch(`${base}/v1/live`, { headers });
    const reader = live.body!.getReader(); assert.match(new TextDecoder().decode((await reader.read()).value), /event: ready/);
    await runtime.close(); await reader.cancel().catch(() => {});
  } finally {
    await runtime.close();
    if (previous === undefined) delete process.env.VIVARIUM_TOKEN; else process.env.VIVARIUM_TOKEN = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});
